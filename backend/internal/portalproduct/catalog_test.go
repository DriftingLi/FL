package portalproduct

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/png"
	"os"
	"slices"
	"testing"

	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"

	"forklift-training/internal/testutil"
)

func productTestImage(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestPortalProductLifecycle(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	assertProductLifecycle(t, newTestService(t, db))
}

func TestPortalProductCategoryScope(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	service := newTestService(t, db)
	ctx := t.Context()
	cover, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatal(err)
	}
	product, err := service.Save(ctx, "test-parts", 0, Fields{Category: "forklift-parts", NameZH: "配件", Cover: cover})
	if err != nil {
		t.Fatal(err)
	}
	publish := func(product Product) {
		t.Helper()
		if err := service.SetPublished(ctx, []Change{{Code: product.Code, Version: product.Version}}, true); err != nil {
			t.Fatal(err)
		}
	}
	assertCount := func(category string, subtree bool, want int) {
		t.Helper()
		products, err := service.public(ctx, category, subtree)
		if err != nil || len(products) != want {
			t.Fatalf("category %s, subtree %v: got %d products, want %d, err=%v", category, subtree, len(products), want, err)
		}
	}
	publish(product)
	product.Draft.Category = "mall-c93"
	moved, err := service.Save(ctx, product.Code, product.Version+1, product.Draft)
	if err != nil {
		t.Fatal(err)
	}
	assertCount("forklift-parts", false, 1)
	assertCount("mall-c93", false, 0)
	publish(moved)
	assertCount("forklift-parts", false, 0)
	assertCount("forklift-parts", true, 1)
	assertCount("parts-tools", true, 1)
	assertCount("mall-c60", true, 1)
	assertCount("mall-c93", false, 1)
	assertCount("attachments-accessories", true, 0)
}

func TestPortalProductImportCategory(t *testing.T) {
	for input, want := range map[string]string{
		"小型叉车":           "small-forklifts",
		"大型叉车":           "large-forklifts",
		"forklift-parts": "forklift-parts",
		"燃油装载机":          "mall-c262",
		"叉车配件、属具与工具 > 叉车配件 > 制动系统 > 刹车片": "mall-c93",
		"mall-c93": "mall-c93",
		"侧移调距叉":    "mall-c151",
		"叉车配件、属具与工具 > 属具及附件 > 叉类 > 侧移调距叉": "mall-c151",
		"mall-c151": "mall-c151",
	} {
		if got, err := importCategory(input); got != want || err != nil {
			t.Errorf("importCategory(%q) = %q, %v; want %q", input, got, err, want)
		}
	}
	if _, err := importCategory("其他"); err == nil {
		t.Fatal("ambiguous category name was accepted")
	}
	if _, err := importCategory("parts-tools"); err == nil {
		t.Fatal("homepage group was accepted as an assignable category")
	}
	for _, removed := range []string{"调距叉", "侧移器", "mall-c152"} {
		if _, err := importCategory(removed); err == nil {
			t.Fatalf("merged-away category %q was accepted", removed)
		}
	}
}

func TestPortalProductTaxonomyShapes(t *testing.T) {
	seen := make(map[string]bool, len(Categories))
	for _, category := range Categories {
		if category.Key == "" {
			t.Fatal("empty category key")
		}
		if seen[category.Key] {
			t.Fatalf("duplicate category key: %s", category.Key)
		}
		seen[category.Key] = true
		if category.Parent != "" {
			if _, ok := categoriesByKey[category.Parent]; !ok {
				t.Fatalf("category %s has unknown parent %s", category.Key, category.Parent)
			}
		}
	}
	if got := categoriesByKey["mall-c151"]; got.Name != "侧移调距叉" || got.Parent != "mall-c142" {
		t.Fatalf("merged category = %+v, want 侧移调距叉 under mall-c142", got)
	}
	for _, removed := range []string{"调距叉", "侧移器", "mall-c152"} {
		if _, ok := categoriesByKey[removed]; ok {
			t.Fatalf("merged-away category %q still present", removed)
		}
	}
}

func TestPortalProductPostgresMigration(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	service := newTestService(t, db)
	items, err := service.Public(t.Context(), "")
	if err != nil || len(items) != 57 {
		t.Fatalf("initial catalog has %d products, err=%v", len(items), err)
	}
	for category, want := range map[string]map[string]string{
		"excavators": {
			"sy75c": "mall-c253", "sy215c-s": "mall-c255", "sy205c-s": "mall-c255",
			"sy265c-s": "mall-c257", "sy305h-s": "mall-c258", "sy485h-s": "mall-c258",
		},
		"loaders": {
			"lg855t-e": "mall-c250", "sw955k-s": "mall-c262", "956gf": "mall-c262",
			"955t": "mall-c262", "956t": "mall-c262", "955gf": "mall-c262",
		},
	} {
		products, err := service.public(t.Context(), category, true)
		if err != nil || len(products) != len(want) {
			t.Fatalf("subtree %s has %d products, want %d, err=%v", category, len(products), len(want), err)
		}
		for _, product := range products {
			if want[product.Code] != product.Category {
				t.Errorf("product %s has category %s, want %s", product.Code, product.Category, want[product.Code])
			}
		}
	}
	counts, err := service.Counts(t.Context())
	if err != nil || counts["mall-c262"] != 5 || counts["mall-c250"] != 1 ||
		counts["excavators"] != 0 || counts["loaders"] != 0 {
		t.Fatalf("unexpected excavator and loader counts: %v, err=%v", counts, err)
	}
	assertProductLifecycle(t, service)
	assertProductImport(t, service)
}

func assertProductLifecycle(t *testing.T, service *Service) {
	t.Helper()
	ctx := t.Context()
	cover, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.Image(ctx, cover, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("draft media publicly visible: %v", err)
	}
	if _, err := service.Image(ctx, cover, false); err != nil {
		t.Fatalf("private preview unavailable: %v", err)
	}

	detailID, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatal(err)
	}
	product, err := service.Save(ctx, "test-product", 0, Fields{
		DetailImages: map[string][]string{"en": {detailID}},
		Category:     "large-forklifts", NameZH: "测试叉车", Cover: cover,
		Model: "中文型号", Description: "中文简介",
	})
	if err != nil {
		t.Fatal(err)
	}
	assertPublic := func(want, enModel, ruDescription string) {
		t.Helper()
		items, err := service.Public(ctx, "large-forklifts")
		if err != nil {
			t.Fatal(err)
		}
		detail, detailErr := service.Detail(ctx, product.Code)
		_, imageErr := service.Image(ctx, detailID, true)
		if want == "" {
			if !errors.Is(detailErr, ErrNotFound) || !errors.Is(imageErr, ErrNotFound) {
				t.Fatalf("hidden detail exposed: %v %v", detailErr, imageErr)
			}
			if len(items) != 0 {
				t.Fatalf("expected hidden product, got %+v", items)
			}
			return
		}
		if len(items) != 1 || items[0].Name["zh"] != want || items[0].Name["en"] != want {
			t.Fatalf("want public name %q and translation fallback, got %+v", want, items)
		}
		item := items[0]
		if detailErr != nil || imageErr != nil || item.DetailImages != nil || len(detail.DetailImages["en"]) != 1 ||
			detail.DetailImages["en"][0] != "/api/portal/product-images/"+detailID {
			t.Fatalf("unexpected public detail: %+v %v %v", detail, detailErr, imageErr)
		}
		if item.Model != "中文型号" || item.ModelI18n["zh"] != "中文型号" || item.ModelI18n["ru"] != "中文型号" ||
			item.ModelI18n["en"] != enModel || item.Description != "中文简介" || item.DescriptionI18n["zh"] != "中文简介" ||
			item.DescriptionI18n["en"] != "中文简介" || item.DescriptionI18n["ru"] != ruDescription {
			t.Fatalf("unexpected public model or description: %+v", item)
		}
	}
	publish := func(version int, value bool) {
		t.Helper()
		if err := service.SetPublished(ctx, []Change{{Code: product.Code, Version: version}}, value); err != nil {
			t.Fatal(err)
		}
	}
	assertPublic("", "", "")
	publish(product.Version, true)
	assertPublic("测试叉车", "中文型号", "中文简介")
	if _, err := service.Image(ctx, cover, true); err != nil {
		t.Fatalf("published cover unavailable: %v", err)
	}
	product.Draft.NameZH = "修改后的叉车"
	product.Draft.ModelEN = " Model EN "
	product.Draft.DescriptionRU = " Описание "
	if _, err := service.Save(ctx, product.Code, product.Version, product.Draft); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale edit was not rejected: %v", err)
	}
	updated, err := service.Save(ctx, product.Code, product.Version+1, product.Draft)
	if err != nil {
		t.Fatal(err)
	}
	assertPublic("测试叉车", "中文型号", "中文简介")
	publish(updated.Version, true)
	assertPublic("修改后的叉车", "Model EN", "Описание")
	publish(updated.Version+1, false)
	assertPublic("", "", "")
	if _, err := service.Image(ctx, cover, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unpublished cover remains public at origin: %v", err)
	}
	publish(updated.Version+2, true)
	assertPublic("修改后的叉车", "Model EN", "Описание")
	counts, err := service.Counts(ctx)
	if err != nil || counts["large-forklifts"] != 1 {
		t.Fatalf("wrong product count: %v, %v", counts, err)
	}
}

func TestPortalProductImport(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}, &importBatch{}); err != nil {
		t.Fatal(err)
	}
	migrateProductCounter(t, db)
	assertProductImport(t, newTestService(t, db))
}

func migrateProductCounter(t *testing.T, db *gorm.DB) {
	t.Helper()
	sql, err := os.ReadFile("../../migrations/000095_portal_product_number_counter.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(string(sql)).Error; err != nil {
		t.Fatal(err)
	}
}

func TestPortalProductAutomaticNumbering(t *testing.T) {
	db := testutil.NewFileDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	migrateProductCounter(t, db)
	service := newTestService(t, db)
	ctx := t.Context()
	fields := Fields{Category: "large-forklifts", NameZH: "测试叉车"}
	if _, err := service.Save(ctx, "prd-000001", 0, fields); err != nil {
		t.Fatal(err)
	}
	type creation struct {
		product Product
		err     error
	}
	const count = 8
	results := make(chan creation, count)
	for range count {
		go func() {
			product, err := service.Save(ctx, "", 0, fields)
			results <- creation{product, err}
		}()
	}
	var codes []string
	for range count {
		result := <-results
		if result.err != nil {
			t.Error(result.err)
		}
		codes = append(codes, result.product.Code)
	}
	slices.Sort(codes)
	for i, code := range codes {
		if want := fmt.Sprintf("prd-%06d", i+2); code != want {
			t.Fatalf("allocated codes %v, expected %s at position %d", codes, want, i)
		}
	}
	if _, err := service.Save(ctx, "", 1, fields); err == nil {
		t.Fatal("edit without a product code was accepted")
	}
}

func TestPortalProductCategoryMergeMigration(t *testing.T) {
	db := testutil.NewPostgresDB(t)

	seed := func(code, category string) {
		t.Helper()
		fields := fieldsJSON(Fields{Category: category, NameZH: code})
		if err := db.Exec(
			"INSERT INTO portal_products (code, draft, live, published, version) VALUES (?, ?, ?, false, 1)",
			code, fields, fields,
		).Error; err != nil {
			t.Fatal(err)
		}
	}
	seed("merge-keep", "mall-c151")
	seed("merge-move", "mall-c152")
	seed("merge-other", "mall-c60")

	apply := func(name string) {
		t.Helper()
		sql, err := os.ReadFile("../../migrations/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Exec(string(sql)).Error; err != nil {
			t.Fatal(err)
		}
	}
	apply("000098_merge_fork_positioner_sideshifter.up.sql")

	categoryAndVersion := func(code string) (string, int) {
		t.Helper()
		var draft, live string
		var version int
		if err := db.Raw(
			"SELECT draft->>'category', live->>'category', version FROM portal_products WHERE code = ?", code,
		).Row().Scan(&draft, &live, &version); err != nil {
			t.Fatal(err)
		}
		if draft != live {
			t.Fatalf("%s draft/live category diverged: %q vs %q", code, draft, live)
		}
		return draft, version
	}
	if got, version := categoryAndVersion("merge-move"); got != "mall-c151" || version != 2 {
		t.Fatalf("merged product category=%q version=%d, want mall-c151/2", got, version)
	}
	if got, version := categoryAndVersion("merge-keep"); got != "mall-c151" || version != 1 {
		t.Fatalf("unchanged c151 product category=%q version=%d, want mall-c151/1", got, version)
	}
	if got, version := categoryAndVersion("merge-other"); got != "mall-c60" || version != 1 {
		t.Fatalf("unrelated product category=%q version=%d, want mall-c60/1", got, version)
	}

	// Re-applying the up migration must be a no-op (idempotent WHERE clause).
	apply("000098_merge_fork_positioner_sideshifter.up.sql")
	if got, version := categoryAndVersion("merge-move"); got != "mall-c151" || version != 2 {
		t.Fatalf("re-applied migration changed product: category=%q version=%d", got, version)
	}

	apply("000098_merge_fork_positioner_sideshifter.down.sql")
}

func assertProductImport(t *testing.T, service *Service) {
	t.Helper()
	template, err := Template()
	if err != nil {
		t.Fatal(err)
	}
	book, err := excelize.OpenReader(bytes.NewReader(template))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	for range detailColumns {
		if err := book.RemoveCol("产品", "O"); err != nil {
			t.Fatal(err)
		}
	}
	oldColumns := columnsWithCode[:]
	if err := book.SetSheetRow("产品", "A1", &oldColumns); err != nil {
		t.Fatal(err)
	}
	sheet := func(cover string) []byte {
		t.Helper()
		rows := [][]string{
			{"大型叉车", "", "自动编号叉车", cover},
			{"大型叉车", "prd-000001", "指定编号叉车", "cover.png"},
			{"大型叉车", "", "另一款自动编号叉车", "cover.png"},
			{"大型叉车", "import-test", "批量叉车", "cover.png", "", "", "中文型号", "中文简介", "", "Model EN", "Модель", "", "Описание", "左侧.png", "右侧.png"},
		}
		for i, row := range rows {
			if err := book.SetSheetRow("产品", fmt.Sprintf("A%d", i+2), &row); err != nil {
				t.Fatal(err)
			}
		}
		data, err := book.WriteToBuffer()
		if err != nil {
			t.Fatal(err)
		}
		return data.Bytes()
	}
	var archive bytes.Buffer
	zipper := zip.NewWriter(&archive)
	for _, name := range []string{"cover.png", "左侧.png", "右侧.png"} {
		entry, err := zipper.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write(productTestImage(t)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zipper.Close(); err != nil {
		t.Fatal(err)
	}
	preview := func(data []byte) Preview {
		t.Helper()
		result, err := service.Preview(t.Context(), 1, data, bytes.NewReader(archive.Bytes()), int64(archive.Len()))
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	bad := preview(sheet("missing.png"))
	if len(bad.Issues) != 1 || bad.Issues[0].Row != 2 || bad.Token != "" {
		t.Fatalf("invalid preflight accepted: %+v", bad)
	}
	good := preview(sheet("cover.png"))
	if len(good.Issues) != 0 || good.Token == "" || good.Count != 4 || !slices.Equal(good.Codes, []string{"prd-000001", "import-test"}) {
		t.Fatalf("valid preflight rejected: %+v", good)
	}
	if _, err := service.Confirm(t.Context(), 2, good.Token, false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another administrator confirmed import: %v", err)
	}
	for range 2 {
		codes, err := service.Confirm(t.Context(), 1, good.Token, false)
		want := []string{"prd-000002", "prd-000001", "prd-000003", "import-test"}
		if err != nil || !slices.Equal(codes, want) {
			t.Fatalf("confirm or replay failed: %v, %v", codes, err)
		}
	}
	var imported Product
	err = service.db.WithContext(t.Context()).First(&imported, "code = ?", "import-test").Error
	if err != nil || imported.Published || imported.Draft.NameZH != "批量叉车" {
		t.Fatalf("expected imported draft: %+v, %v", imported, err)
	}
	if imported.Draft.ModelEN != "Model EN" || imported.Draft.ModelRU != "Модель" ||
		imported.Draft.DescriptionEN != "" || imported.Draft.DescriptionRU != "Описание" {
		t.Fatalf("unexpected imported translations: %+v", imported.Draft)
	}
	photos := []string{imported.Draft.Cover, imported.Draft.Image2, imported.Draft.Image3}
	if photos[2] == "" || validatePhotos(photos[0], photos[1], photos[2]) != nil {
		t.Fatalf("invalid imported photos: %v", photos)
	}
	for step, published := range []bool{false, true, false} {
		if step > 0 {
			if err := service.SetPublished(t.Context(), []Change{{Code: imported.Code, Version: imported.Version}}, published); err != nil {
				t.Fatal(err)
			}
			imported.Version++
		}
		for _, id := range photos {
			_, err := service.Image(t.Context(), id, true)
			if (published && err != nil) || (!published && !errors.Is(err, ErrNotFound)) {
				t.Fatalf("image %s published=%v: %v", id, published, err)
			}
		}
		if published {
			items, err := service.Public(t.Context(), "large-forklifts")
			if err != nil {
				t.Fatal(err)
			}
			idx := slices.IndexFunc(items, func(item PublicProduct) bool { return item.Code == imported.Code })
			const prefix = "/api/portal/product-images/"
			if idx < 0 || items[idx].Image != prefix+photos[0] || !slices.Equal(items[idx].Images, []string{prefix + photos[0], prefix + photos[1], prefix + photos[2]}) {
				t.Fatalf("unexpected photo order: %v", items)
			}
		}
	}
	duplicate := preview(sheet("cover.png"))
	if len(duplicate.Issues) != 2 || duplicate.Token != "" {
		t.Fatalf("duplicate product accepted: %+v", duplicate)
	}

	legacy := excelize.NewFile()
	defer func() { _ = legacy.Close() }()
	header := []string{"分类", "产品编号", "中文名", "封面文件名", "英文名", "俄文名", "型号", "简介", "排序"}
	row := []string{"大型叉车", "legacy-import", "旧模板叉车", "cover.png", "", "", "旧型号", "旧简介"}
	if err := legacy.SetSheetName("Sheet1", "产品"); err != nil {
		t.Fatal(err)
	}
	for cell, values := range map[string][]string{"A1": header, "A2": row} {
		if err := legacy.SetSheetRow("产品", cell, &values); err != nil {
			t.Fatal(err)
		}
	}
	legacyData, err := legacy.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	if old := preview(legacyData.Bytes()); old.Token == "" || old.Count != 1 || len(old.Issues) != 0 {
		t.Fatalf("legacy template rejected: %+v", old)
	}
}
