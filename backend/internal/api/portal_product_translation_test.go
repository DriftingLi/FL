package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/config"
	"forklift-training/internal/model"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"

	"github.com/xuri/excelize/v2"
)

func TestPortalProductTranslationImportHTTP(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	deps := newContractDepsWithStorage(t, db, &config.Config{JWTSecretKey: "portal-product-translation-test"}, storage.NewLocalStorage(t.TempDir()))
	key := os.Getenv("PORTAL_TRANSLATION_TEST_DEEPSEEK_KEY")
	baseURL, modelName := "https://api.deepseek.com", "deepseek-v4-flash"
	if key == "" {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			var req struct {
				Messages []struct{ Content string }
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Messages) != 2 {
				http.Error(w, "invalid completion request", http.StatusBadRequest)
				return
			}
			var fields map[string]string
			content := req.Messages[1].Content
			if _, payload, ok := strings.Cut(content, "\n"); ok {
				content = payload
			}
			if err := json.Unmarshal([]byte(content), &fields); err != nil {
				http.Error(w, "invalid translation fields", http.StatusBadRequest)
				return
			}
			result := `{"name_en":"Electric forklift","name_ru":"Электропогрузчик","description_en":"Rated load 2.5 ⟦G0⟧, lift height 3 ⟦G1⟧.","description_ru":"Номинальная грузоподъёмность 2,5 ⟦G0⟧, высота подъёма 3 ⟦G1⟧."}`
			if strings.HasPrefix(fields["description_en"], "⟦p0⟧") || strings.HasPrefix(fields["description_ru"], "⟦p0⟧") {
				result = `{"name_en":"Electric forklift","name_ru":"Электропогрузчик","description_en":"⟦p0⟧Rated load ⟦T1⟧ ⟦G0⟧, lift height ⟦T2⟧ ⟦G1⟧.","description_ru":"⟦p0⟧Номинальная грузоподъёмность ⟦T1⟧ ⟦G0⟧, высота подъёма ⟦T2⟧ ⟦G1⟧."}`
			}
			if len(fields) == 1 && fields["name_ru"] != "" {
				result = `{"name_ru":"Электропогрузчик"}`
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
				"finish_reason": "stop", "message": map[string]string{"role": "assistant", "content": result},
			}}})
		}))
		t.Cleanup(server.Close)
		baseURL, key = server.URL, "local-test"
	}
	ctx := t.Context()
	if err := deps.AIConfigSvc.CreateConfig(ctx, "translation-test", key, baseURL, modelName, "", aiassistant.ReasoningNone, nil); err != nil {
		t.Fatal("cannot create translation model configuration")
	}
	var ai model.AIConfig
	if err := db.First(&ai, "name = ?", "translation-test").Error; err != nil {
		t.Fatal(err)
	}
	if err := deps.AIConfigSvc.SetBinding(ctx, aiassistant.FeaturePortalProductTranslate, ai.ID); err != nil {
		t.Fatal(err)
	}
	admin := testutil.SeedAdmin(t, db, "translation-test", "unused")
	token, err := deps.Session.Issue(admin.AdminID, admin.Username, "admin")
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(deps)
	const path = "/api/admin/portal-products"
	previewRequest := portalTranslationPreviewRequest(t, path+"/import/preview", token)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, previewRequest)
	var preview portalproduct.Preview
	if err := json.Unmarshal(adminData(t, rec, http.StatusOK), &preview); err != nil || preview.Count != 3 || len(preview.Codes) != 0 || preview.Token == "" {
		t.Fatalf("import preview: %+v, %v", preview, err)
	}
	var codes []string
	for range 2 {
		body := adminData(t, doWithToken(t, router, token, http.MethodPost, path+"/import/confirm",
			map[string]any{"token": preview.Token, "auto_translate": true}), http.StatusOK)
		var confirmed []string
		if err := json.Unmarshal(body, &confirmed); err != nil || len(confirmed) != 3 {
			t.Fatalf("import codes: %s, %v", body, err)
		}
		if codes != nil && !slices.Equal(codes, confirmed) {
			t.Fatalf("confirmation changed codes: %v -> %v", codes, confirmed)
		}
		codes = confirmed
	}
	for i, code := range codes {
		if !strings.HasPrefix(code, "prd-") || slices.Contains(codes[:i], code) {
			t.Fatalf("invalid generated codes: %v", codes)
		}
	}
	forkliftCode, manualCode := codes[0], codes[1]
	list := func() portalproduct.AdminList {
		t.Helper()
		var data portalproduct.AdminList
		if err := json.Unmarshal(adminData(t, doWithToken(t, router, token, http.MethodGet, path, nil), http.StatusOK), &data); err != nil {
			t.Fatal(err)
		}
		return data
	}
	ready := list()
	if len(ready.Translations) != 1 || ready.Translations[forkliftCode].Status != "queued" {
		t.Fatalf("automatic queue: %+v", ready.Translations)
	}
	for _, product := range ready.Products {
		if product.Code == manualCode {
			product.Draft.NameRU = ""
			adminData(t, doWithToken(t, router, token, http.MethodPost, path, portalproduct.SaveRequest{
				Code: product.Code, Version: product.Version, Draft: product.Draft,
			}), http.StatusOK)
		}
	}
	for range 2 {
		adminData(t, doWithToken(t, router, token, http.MethodPost, path+"/"+manualCode+"/translation", nil), http.StatusOK)
	}
	if pending := list().Translations; len(pending) != 2 || pending[forkliftCode].Status != "queued" || pending[manualCode].Status != "queued" {
		t.Fatalf("queued products: %+v", pending)
	}
	adminData(t, doWithToken(t, router, token, http.MethodPut, path+"/publication", portalproduct.PublicationRequest{
		Products: []portalproduct.Change{{Code: forkliftCode, Version: 1}}, Publish: new(true),
	}), http.StatusOK)

	var data portalproduct.AdminList
	workerContext, stopWorkers := context.WithCancel(ctx)
	defer stopWorkers()
	deps.StartDaemons(workerContext)
	deadline := time.Now().Add(70 * time.Second)
	for time.Now().Before(deadline) {
		data = list()
		first, second := data.Translations[forkliftCode], data.Translations[manualCode]
		if first.Status == "failed" || second.Status == "failed" {
			t.Fatalf("translation failed: %+v", data.Translations)
		}
		if first.Status == "done" && second.Status == "done" {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if data.Translations[forkliftCode].Status != "done" || data.Translations[manualCode].Status != "done" {
		t.Fatalf("translation did not complete: %+v", data.Translations)
	}
	products := make(map[string]portalproduct.Product)
	for _, product := range data.Products {
		products[product.Code] = product.Product
	}
	forklift, manual := products[forkliftCode], products[manualCode]
	if forklift.Draft.NameEN == "" || forklift.Draft.NameRU == "" || forklift.Draft.Model != "CPD25" ||
		!strings.Contains(forklift.Draft.DescriptionEN, "2.5") ||
		!strings.Contains(strings.ReplaceAll(forklift.Draft.DescriptionRU, ",", "."), "2.5") ||
		manual.Draft.NameEN != "Manual English name" || manual.Draft.NameRU == "" {
		t.Fatalf("unexpected translated drafts: %+v / %+v", forklift.Draft, manual.Draft)
	}
	public := func() portalproduct.PublicProduct {
		t.Helper()
		var items []portalproduct.PublicProduct
		reply := doWithToken(t, router, "", http.MethodGet, "/api/portal/products?category=large-forklifts", nil)
		if err := json.Unmarshal(adminData(t, reply, http.StatusOK), &items); err != nil {
			t.Fatal(err)
		}
		for _, item := range items {
			if item.Code == forklift.Code {
				return item
			}
		}
		t.Fatal("published forklift missing")
		return portalproduct.PublicProduct{}
	}
	if item := public(); item.Name["en"] != forklift.Draft.NameZH {
		t.Fatalf("translated draft visible before confirmation: %+v", item)
	}
	adminData(t, doWithToken(t, router, token, http.MethodPut, path+"/publication", portalproduct.PublicationRequest{
		Products: []portalproduct.Change{{Code: forklift.Code, Version: forklift.Version}}, Publish: new(true),
	}), http.StatusOK)
	if item := public(); item.Name["en"] != forklift.Draft.NameEN || item.DescriptionI18n["ru"] != forklift.Draft.DescriptionRU {
		t.Fatalf("published translations missing: %+v", item)
	}
	t.Logf("en: %s / %s; ru: %s / %s", forklift.Draft.NameEN, forklift.Draft.DescriptionEN, forklift.Draft.NameRU, forklift.Draft.DescriptionRU)
}

func portalTranslationPreviewRequest(t *testing.T, path, token string) *http.Request {
	t.Helper()
	template, err := portalproduct.Template()
	if err != nil {
		t.Fatal(err)
	}
	book, err := excelize.OpenReader(bytes.NewReader(template))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	for cell, row := range map[string][]string{
		"A2": {"大型叉车", "电动叉车", "cover.png", "", "", "CPD25", "额定载荷 2.5 吨，起升高度 3 米。"},
		"A3": {"大型叉车", "电动叉车", "cover.png", "Manual English name", "Электропогрузчик"},
		"A4": {"大型叉车", "电动叉车", "cover.png", "Electric forklift", "Электропогрузчик"},
	} {
		if err := book.SetSheetRow("产品", cell, &row); err != nil {
			t.Fatal(err)
		}
	}
	sheet, err := book.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	var archive bytes.Buffer
	zipper := zip.NewWriter(&archive)
	entry, err := zipper.Create("cover.png")
	if err != nil {
		t.Fatal(err)
	}
	if err := png.Encode(entry, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	if err := zipper.Close(); err != nil {
		t.Fatal(err)
	}
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for _, file := range []struct {
		field, name string
		data        []byte
	}{{"excel", "products.xlsx", sheet.Bytes()}, {"zip", "covers.zip", archive.Bytes()}} {
		part, err := writer.CreateFormFile(file.field, file.name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(file.data); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, path, &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	return req
}
