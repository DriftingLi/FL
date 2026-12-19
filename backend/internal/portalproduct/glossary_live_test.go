package portalproduct

import (
	"context"
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/testutil"
	"github.com/cloudwego/eino/schema"
	"go.uber.org/zap"
)

type glossaryCounter struct {
	translationModel
	calls int
}

func (m *glossaryCounter) CompleteStructured(ctx context.Context, f string, msg []*schema.Message, s string, o aiassistant.StructuredCompleteOptions) (string, error) {
	m.calls++
	return m.translationModel.CompleteStructured(ctx, f, msg, s, o)
}

// Opt in with a private local snapshot. The fixture and credentials stay outside git.
func TestGlossaryLive(t *testing.T) {
	path := os.Getenv("PORTAL_GLOSSARY_FIXTURE")
	if path == "" || os.Getenv("PORTAL_TRANSLATION_TEST_DEEPSEEK_KEY") == "" {
		t.Skip("live glossary check disabled")
	}
	var rows []struct {
		Code  string
		Draft Fields
	}
	b, e := os.ReadFile(path)
	if e != nil || json.Unmarshal(b, &rows) != nil {
		t.Fatal("check glossary fixture")
	}
	model := &glossaryCounter{aiassistant.NewEinoModel(catalogLiveResolver{}, zap.NewNop()), 0}
	wanted := map[string]bool{"prd-000001": true, "prd-000033": true, "prd-000055": true, "prd-000159": true, "prd-000226": true, "prd-000259": true}
	for _, r := range rows {
		if !wanted[r.Code] {
			continue
		}
		delete(wanted, r.Code)
		t.Run(r.Code, func(t *testing.T) {
			db := testutil.NewMemoryDB(t)
			ctx := t.Context()
			check := func(err error) {
				if err != nil {
					t.Fatal(err)
				}
			}
			check(db.AutoMigrate(&Product{}, &translationJob{}))
			svc := newTestService(t, db)
			p := Product{Code: r.Code, Draft: r.Draft, Live: r.Draft, Published: true, Version: 1}
			check(db.Create(&p).Error)
			before := model.calls
			issues := translationIssues(r.Draft, nil, nil)
			req := TranslationRepair{Code: r.Code, Version: 1}
			for _, issue := range issues {
				if issue.Manual {
					req.Replace = append(req.Replace, issue.Key)
				} else {
					req.Fields = append(req.Fields, issue.Key)
				}
			}
			if len(issues) > 0 {
				check(svc.repairTranslations(ctx, []TranslationRepair{req}))
				for range translationAttempts {
					check(svc.runTranslation(ctx, model))
					j := getTranslationJob(t, db, p.Code)
					t.Log("worker", j.Status, j.Reason, j.publicStatus().Problems)
					if j.Status != translationQueued {
						break
					}
					check(db.Model(&j).Update("ready_at", time.Now()).Error)
				}
			}
			var saved Product
			check(db.First(&saved).Error)
			if !reflect.DeepEqual(saved.Live, r.Draft) {
				t.Fatal("live changed")
			}
			remaining := translationIssues(saved.Draft, nil, nil)
			t.Log("fields", len(issues), "requests", model.calls-before, "remaining", len(remaining))
			for _, f := range translationFields(&saved.Draft) {
				for _, issue := range issues {
					if f.key == issue.Key {
						t.Log(f.key, *f.target)
					}
				}
			}
			if len(remaining) > 0 {
				t.Error("remaining issues")
			}
		})
	}
	if len(wanted) > 0 {
		t.Fatal("missing products", wanted)
	}
	for _, sample := range []struct{ title, body string }{
		{"仓储物流", "设备选型\n使用中力电动堆高车搬运托盘，额定载荷 1500kg。"},
		{"整机交付", "交付记录\n合力 CPCD30 叉车已完成装柜，货叉长度 1220mm。"},
	} {
		for _, lang := range []string{"en", "ru"} {
			t.Run(sample.title+lang, func(t *testing.T) {
				doc := paragraphs(sample.body)
				doc.Content[0].Type = "heading"
				doc.Content[0].Attrs = map[string]int{"level": 3}
				doc.Content[1].Content[0].Marks = []RichMark{{Type: "bold"}}
				title, _, err := TranslateBlock(t.Context(), model, lang, "", sample.title, nil)
				if err != nil || title == "" {
					t.Fatal("title failed")
				}
				before := model.calls
				for range 3 {
					text, out, err := TranslateBlock(t.Context(), model, lang, sample.title, sample.body, doc)
					if err != nil {
						t.Log("retry", translationFailure(err))
						continue
					}
					if out == nil || len(out.Content) != 2 || out.Content[0].Type != "heading" || len(out.Content[1].Content[0].Marks) != 1 || strings.Contains(text, "⟦") {
						t.Fatal("format changed")
					}
					t.Log(title, text, "requests", model.calls-before)
					return
				}
				t.Error("rich translation failed")
			})
		}
	}
	t.Log("requests", model.calls)
}
