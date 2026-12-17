package portalproduct

import (
	"bytes"
	"encoding/json"
	"forklift-training/internal/testutil"
	"github.com/gin-gonic/gin"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRichWorkflow(t *testing.T) {
	var d RichDocument
	if err := json.Unmarshal([]byte(`{"type":"doc","content":[{"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"特点"}]},{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"动力","marks":[{"type":"bold"}]},{"type":"text","text":" 80V/400Ah"}]}]}]}]}`), &d); err != nil {
		t.Fatal(err)
	}
	f := Fields{Rich: &d}
	if err := f.normalizeRich(); err != nil || f.Description != "特点\n动力 80V/400Ah" {
		t.Fatal(err, f.Description)
	}
	job := translationJob{}
	input := job.input(f)
	out := strings.NewReplacer("特点", "Features", "动力", "Power").Replace(input["description_en"])
	if job.mergeTranslations(&f, input, map[string]string{"description_en": strings.ReplaceAll(out, "⟦T1⟧", "")}) {
		t.Fatal("accepted lost parameter")
	}
	if _, text := decodeRich(&d, "⟦p0⟧Features⟦p1⟧⟦T1⟧ ⟦B⟧Power⟦/B⟧"); text != "Features\n80V/400Ah Power" {
		t.Fatal("reordered bold phrase", text)
	}
	if !job.mergeTranslations(&f, input, map[string]string{"description_en": out}) || f.DescriptionEN != "Features\nPower 80V/400Ah" {
		t.Fatal(f.DescriptionEN, out)
	}
	old := f
	f.Rich = f.Rich.clone()
	f.Rich.Content[0].Type = "paragraph"
	f.Rich.Content[0].Attrs = nil
	job.prepareEdit(old, &f)
	if f.RichEN.Content[0].Type != "paragraph" || job.input(f)["description_en"] != "" {
		t.Fatal("format sync")
	}
	f.Rich.Content[0].Type = "script"
	if f.normalizeRich() == nil {
		t.Fatal("accepted unsupported node")
	}
}

func TestMigratorPackage(t *testing.T) {
	root := os.Getenv("FL_MIGRATOR_PACKAGE")
	if root == "" {
		t.Skip("optional migrator smoke export")
	}
	files, err := filepath.Glob(filepath.Join(root, "*", "产品.xlsx"))
	if err != nil || len(files) == 0 {
		t.Fatal(err, root)
	}
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}, &importBatch{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	migrateProductCounter(t, db)
	s := newTestService(t, db)
	for _, p := range files {
		sheet, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		zip, err := os.ReadFile(filepath.Join(filepath.Dir(p), "图片.zip"))
		if err != nil {
			t.Fatal(err)
		}
		preview, err := s.Preview(t.Context(), 1, sheet, bytes.NewReader(zip), int64(len(zip)))
		if err != nil || preview.Count == 0 {
			t.Fatal(err, preview)
		}
		codes, err := s.Confirm(t.Context(), 1, preview.Token, true)
		if err != nil || len(codes) != preview.Count {
			t.Fatal(err, len(codes))
		}
		t.Log("imported", len(codes))
	}
}

func TestProductWorkspaceDecision(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	svc := newTestService(t, db)
	d := Fields{Category: "large-forklifts", NameZH: "叉车", NameEN: "Forklift", NameRU: "Погрузчик", Rich: paragraphs("加长型"), DescriptionEN: "Long", DescriptionRU: "Длинный"}
	if err := d.normalizeRich(); err != nil {
		t.Fatal(err)
	}
	p := Product{Code: "test", Draft: d, Version: 1}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	h := handler{service: svc}
	run := func(method, body string, fn gin.HandlerFunc, want int) string {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(method, "/", strings.NewReader(body))
		ctx.Params = gin.Params{{Key: "code", Value: p.Code}}
		fn(ctx)
		if recorder.Code != want {
			t.Fatalf("%d: %s", recorder.Code, recorder.Body.String())
		}
		return recorder.Body.String()
	}
	if !strings.Contains(run("GET", "", h.stats, 200), `"draft":1`) {
		t.Fatal("missing draft count")
	}
	if !strings.Contains(run("GET", "", h.workspace, 200), "description_rich") {
		t.Fatal("missing rich description")
	}
	req := `{"field":"description_en","version":1,"translate":true}`
	run("POST", req, h.decision, 200)
	run("POST", req, h.decision, 409)
	page, err := svc.adminSnapshot(t.Context(), AdminListQuery{Translation: "queued", Queue: true, Codes: "test"})
	if err != nil || page.Total != 1 {
		t.Fatal(err, page.Total)
	}
	if err := svc.runTranslation(t.Context(), translationFake(func() (string, error) { return `{"description_en":"⟦p0⟧Extended"}`, nil })); err != nil {
		t.Fatal(err)
	}
	var updated Product
	if err := db.First(&updated).Error; err != nil || updated.Draft.DescriptionEN != "Extended" || updated.Draft.DescriptionRU != "Длинный" || updated.Live.DescriptionEN != "" {
		t.Fatal(err, updated)
	}
}
