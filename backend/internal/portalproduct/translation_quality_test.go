package portalproduct

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/testutil"
	"github.com/cloudwego/eino/schema"
	"go.uber.org/zap"
)

func TestRussianCatalogChecks(t *testing.T) {
	for _, tc := range []struct{ source, value, want string }{
		{"适用于新昌490B", "для Xinchang 490B", "pinyin"},
		{"适用于新昌490B", "Подходит для Синьчай 490B", "brand"},
		{"Electric forklift", "Electric forklift", "language"},
		{"适用于新昌490B", "Подходит для Синьчан 490B", ""},
		{"适用于新昌490B", "Подходит для Синьчан 490C", "parameters"},
		{"适用于新昌490B", "for Xinchang 490B", "pinyin"},
		{"新柴 490B", "Xinchai 490B", "pinyin"},
		{"宝骊 KBE35-X1B", "Baoli KBE35-X1B", ""},
		{"比亚迪 EL-PRO", "BYD EL-PRO", ""},
		{"电动叉车", "Electric forklift", "language"},
		{"电动叉车", "Электрический forklift", "mixed"},
		{"四支点锂电叉车", "4-опорный литиевый погрузчик", ""},
		{"三轮叉车", "3-wheel погрузчик", "mixed"},
		{"四支点 2.0T", "4-опорный 3.0T", "parameters"},
		{"适用于新昌490B", "Подходит для Синьчан 490В", "parameters"},
		{"适用于 Xinchang 490B", "Подходит для Xinchang 490B", ""},
	} {
		if got := checkTranslation("model_ru", tc.source, tc.value, 100); got != tc.want {
			t.Errorf("%s → %s: got %s, want %s", tc.source, tc.value, got, tc.want)
		}
	}
}

type retryCatalogModel struct {
	t     *testing.T
	calls int
}

func (m *retryCatalogModel) CompleteStructured(_ context.Context, _ string, msgs []*schema.Message, _ string, _ aiassistant.StructuredCompleteOptions) (string, error) {
	var input map[string]string
	if json.Unmarshal([]byte(msgs[1].Content), &input) != nil || len(input) != 1 {
		m.t.Fatal("mixed languages", msgs[1].Content)
	}
	m.calls++
	switch m.calls {
	case 1:
		if input["model_en"] == "" {
			m.t.Fatal(input)
		}
		return `{"model_en":"For Xinchang 490B"}`, nil
	case 2:
		if input["model_ru"] == "" {
			m.t.Fatal(input)
		}
		return `{"model_ru":"для Xinchang 490B"}`, nil
	default:
		if input["model_ru"] == "" || !strings.Contains(msgs[0].Content, "上次 model_ru 校验失败") {
			m.t.Fatal("missing feedback")
		}
		return `{"model_ru":"Подходит для Синьчан 490B"}`, nil
	}
}

func TestCatalogFeedback(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	svc := newTestService(t, db)
	p, err := svc.Save(t.Context(), "feedback", 0, Fields{Category: "large-forklifts", Model: "适用于新昌490B"})
	if err != nil {
		t.Fatal(err)
	}
	model := &retryCatalogModel{t: t}
	if err := svc.runTranslation(t.Context(), model); err != nil {
		t.Fatal(err)
	}
	j := getTranslationJob(t, db, p.Code)
	if j.Status != translationQueued || j.publicStatus().Problems["model_ru"] != "pinyin" || model.calls != 2 {
		t.Fatal(j)
	}
	if err := db.Model(&j).Update("ready_at", time.Now()).Error; err != nil {
		t.Fatal(err)
	}
	if err := svc.runTranslation(t.Context(), model); err != nil {
		t.Fatal(err)
	}
	j = getTranslationJob(t, db, p.Code)
	if j.Status != translationDone || len(j.publicStatus().Problems) != 0 || model.calls != 3 {
		t.Fatal(j)
	}
}

type catalogLiveResolver struct{ aiassistant.ConfigResolver }

func (catalogLiveResolver) ResolveFeatureSettings(context.Context, string) (aiassistant.ChatSettings, error) {
	return aiassistant.ChatSettings{BaseURL: "https://api.deepseek.com", Model: "deepseek-v4-flash", ReasoningEffort: aiassistant.ReasoningNone, APIKey: os.Getenv("PORTAL_TRANSLATION_TEST_DEEPSEEK_KEY")}, nil
}

func TestRussianHistoricalRepairs(t *testing.T) {
	verifyHistoricalRepairs(t, translationFake(func() (string, error) {
		return `{"model_ru":"Подходит для Синьчан 490B","name_ru":"Электропогрузчик","description_ru":"⟦p0⟧Мощный привод ⟦T1⟧"}`, nil
	}))
}

func TestDeepSeekRussianRepairs(t *testing.T) {
	if os.Getenv("PORTAL_TRANSLATION_TEST_DEEPSEEK_KEY") == "" {
		t.Skip("requires explicit live test key")
	}
	model := aiassistant.NewEinoModel(catalogLiveResolver{}, zap.NewNop())
	verifyHistoricalRepairs(t, model)
	for _, s := range []string{"适用于新昌490B", "比亚迪 EL-PRO系列 2.0T四支点锂电叉车", "宝骊 KBE35-X1B", "适用于新柴490B"} {
		db := testutil.NewMemoryDB(t)
		if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
			t.Fatal(err)
		}
		svc := newTestService(t, db)
		p, err := svc.Save(t.Context(), "sample", 0, Fields{Category: "large-forklifts", Model: s})
		if err != nil {
			t.Fatal(err)
		}
		for n := 1; n <= translationAttempts; n++ {
			if err = svc.runTranslation(t.Context(), model); err != nil {
				t.Fatal("worker failed")
			}
			job := getTranslationJob(t, db, p.Code)
			if job.Status == translationDone {
				break
			}
			t.Log(s, "attempt", n, job.Reason, job.publicStatus().Problems)
			if job.Status != translationQueued {
				t.Errorf("translation failed %s", s)
				break
			}
			if err = db.Model(&job).Update("ready_at", time.Now()).Error; err != nil {
				t.Fatal(err)
			}
		}
		var saved Product
		if err := db.First(&saved).Error; err != nil || saved.Draft.ModelEN == "" || saved.Draft.ModelRU == "" {
			t.Error("missing output", s)
		}
		t.Log(s, saved.Draft.ModelEN, saved.Draft.ModelRU)
	}
}

func verifyHistoricalRepairs(t *testing.T, model translationModel) {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	svc := newTestService(t, db)
	d := Fields{NameZH: "电动叉车", NameEN: "Electric forklift", NameRU: "Electric forklift", Model: "适用于新昌490B", ModelEN: "For Xinchang 490B", ModelRU: "для Xinchang 490B"}
	other := Fields{Description: "动力强劲 80V", Rich: paragraphs("动力强劲 80V"), DescriptionEN: "Manual English 80V", RichEN: paragraphs("Manual English 80V"), DescriptionRU: "Powerful drive 80V", RichRU: paragraphs("Powerful drive 80V")}
	products := []Product{{Code: "old-a", Draft: d, Live: d, Published: true, Version: 1}, {Code: "old-b", Draft: other, Live: other, Published: true, Version: 1}}
	if err := db.Create(&products).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&translationJob{Code: "old-a", TranslationStatus: TranslationStatus{Status: translationDone}, Generated: map[string]bool{"model_ru": true, "name_ru": true}}).Error; err != nil {
		t.Fatal(err)
	}
	a, err := svc.translationAudit(ctx, nil)
	if err != nil || len(a.Rows) != 2 || len(a.Rows[0].Issues) != 2 || !a.Rows[1].Issues[0].Manual {
		t.Fatal(err, a)
	}
	req := []TranslationRepair{{Code: "old-a", Version: 1, Fields: []string{"model_ru", "name_ru"}}, {Code: "old-b", Version: 1, Fields: []string{"description_ru"}}}
	if err := svc.repairTranslations(ctx, req); err == nil {
		t.Fatal("unapproved manual replacement")
	}
	req[1].Fields = nil
	req[1].Replace = []string{"description_ru"}
	if err := svc.repairTranslations(ctx, req); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := svc.runTranslation(ctx, model); err != nil {
			t.Fatal("worker error")
		}
	}
	result, err := svc.translationAudit(ctx, []string{"old-a", "old-b"})
	if err != nil || len(result.Rows) != 2 {
		t.Fatal(err)
	}
	for _, row := range result.Rows {
		if len(row.Issues) > 0 || len(row.LiveIssues) == 0 || row.Product.State != StatePending {
			t.Fatal(row.Code, row.Status, row.Issues)
		}
		t.Log(row.Code, row.Product.Draft.NameRU, row.Product.Draft.ModelRU, row.Product.Draft.DescriptionRU)
	}
	first, second := result.Rows[0].Product, result.Rows[1].Product
	if first.Draft.ModelEN != d.ModelEN || first.Live.ModelRU != d.ModelRU || second.Draft.DescriptionEN != other.DescriptionEN || second.Live.DescriptionRU != other.DescriptionRU || second.Draft.RichRU == nil {
		t.Fatal("unexpected overwrite")
	}
}
