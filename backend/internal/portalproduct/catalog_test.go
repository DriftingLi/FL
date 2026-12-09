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
	if err := db.AutoMigrate(&Product{}, &Media{}); err != nil {
		t.Fatal(err)
	}
	assertProductLifecycle(t, New(db))
}

func TestPortalProductCategoryScope(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}); err != nil {
		t.Fatal(err)
	}
	service := New(db)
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
		"叉车配件、属具与工具 > 叉车配件 > 制动系统 > 刹车片": "mall-c93",
		"mall-c93": "mall-c93",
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
}

func TestPortalProductPostgresMigration(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	service := New(db)
	items, err := service.Public(t.Context(), "")
	if err != nil || len(items) != 57 {
		t.Fatalf("initial catalog has %d products, err=%v", len(items), err)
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

	product, err := service.Save(ctx, "test-product", 0, Fields{Category: "large-forklifts", NameZH: "测试叉车", Cover: cover})
	if err != nil {
		t.Fatal(err)
	}
	assertPublic := func(want string) {
		t.Helper()
		items, err := service.Public(ctx, "large-forklifts")
		if err != nil {
			t.Fatal(err)
		}
		if want == "" {
			if len(items) != 0 {
				t.Fatalf("expected hidden product, got %+v", items)
			}
		} else if len(items) != 1 || items[0].Name["zh"] != want || items[0].Name["en"] != want {
			t.Fatalf("want public name %q and translation fallback, got %+v", want, items)
		}
	}
	publish := func(version int, value bool) {
		t.Helper()
		if err := service.SetPublished(ctx, []Change{{Code: product.Code, Version: version}}, value); err != nil {
			t.Fatal(err)
		}
	}
	assertPublic("")
	publish(product.Version, true)
	assertPublic("测试叉车")
	if _, err := service.Image(ctx, cover, true); err != nil {
		t.Fatalf("published cover unavailable: %v", err)
	}
	product.Draft.NameZH = "修改后的叉车"
	if _, err := service.Save(ctx, product.Code, product.Version, product.Draft); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale edit was not rejected: %v", err)
	}
	updated, err := service.Save(ctx, product.Code, product.Version+1, product.Draft)
	if err != nil {
		t.Fatal(err)
	}
	assertPublic("测试叉车")
	publish(updated.Version, true)
	assertPublic("修改后的叉车")
	publish(updated.Version+1, false)
	assertPublic("")
	if _, err := service.Image(ctx, cover, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unpublished cover remains public at origin: %v", err)
	}
	publish(updated.Version+2, true)
	assertPublic("修改后的叉车")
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
	assertProductImport(t, New(db))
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
	if err := db.AutoMigrate(&Product{}); err != nil {
		t.Fatal(err)
	}
	migrateProductCounter(t, db)
	service := New(db)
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
	sheet := func(cover string) []byte {
		t.Helper()
		rows := [][]string{
			{"大型叉车", "", "自动编号叉车", cover},
			{"大型叉车", "prd-000001", "指定编号叉车", "cover.png"},
			{"大型叉车", "", "另一款自动编号叉车", "cover.png"},
			{"大型叉车", "import-test", "批量叉车", "cover.png"},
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
	entry, err := zipper.Create("cover.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write(productTestImage(t)); err != nil {
		t.Fatal(err)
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
	if _, err := service.Confirm(t.Context(), 2, good.Token); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another administrator confirmed import: %v", err)
	}
	for range 2 {
		codes, err := service.Confirm(t.Context(), 1, good.Token)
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
	duplicate := preview(sheet("cover.png"))
	if len(duplicate.Issues) != 2 || duplicate.Token != "" {
		t.Fatalf("duplicate product accepted: %+v", duplicate)
	}
}
