package portalproduct

import (
	"archive/zip"
	"bytes"
	"reflect"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"

	"forklift-training/internal/testutil"
)

func TestDetailImport(t *testing.T) {
	images := map[string]pendingMedia{"a.jpg": {Media: Media{ID: "1"}}, "b.jpg": {Media: Media{ID: "2"}}, "c.jpg": {Media: Media{ID: "3"}}}
	var fields Fields
	err := importDetails(t.Context(), &fields, []string{"b.jpg； a.jpg\nc.jpg", "", "a.jpg;b.jpg", ""}, nil, images)
	want := map[string][]string{"common": {"2", "1", "3"}, "en": {"1", "2"}}
	if err != nil || !reflect.DeepEqual(fields.DetailImages, want) {
		t.Fatalf("details: %v, %v", fields.DetailImages, err)
	}
	for _, value := range []string{"missing.jpg", "a.jpg;a.jpg"} {
		err = importDetails(t.Context(), &fields, []string{"", "", "", value}, nil, images)
		if err == nil || !strings.Contains(err.Error(), "俄文详情图") {
			t.Fatalf("missing issue for %s: %v", value, err)
		}
	}
}

func TestDetailArchiveIssue(t *testing.T) {
	row := make([]string, 19)
	row[17] = "image.png；bad.gif"
	issue, ok := archiveIssue([][]string{nil, row}, "bad.gif", "格式错误").(*archiveRowError)
	if !ok || issue.Row != 3 || !strings.Contains(issue.Message, "英文详情图") || !strings.Contains(issue.Message, "bad.gif") {
		t.Fatalf("unexpected row issue: %v", issue)
	}
}

func TestDetailWorkbookPublication(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}, &importBatch{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	migrateProductCounter(t, db)
	service := newTestService(t, db)
	template, err := Template()
	if err != nil {
		t.Fatal(err)
	}
	book, err := excelize.OpenReader(bytes.NewReader(template))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	for _, name := range []string{"cover.png", "first.png", "second.png"} {
		file, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write(productTestImage(t)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	for _, row := range []string{"2", "3"} {
		for column, text := range map[string]string{
			"A": "大型叉车", "B": "叉车" + row, "C": "cover.png", "O": "second.png；first.png", "Q": "first.png",
		} {
			if err := book.SetCellStr("产品", column+row, text); err != nil {
				t.Fatal(err)
			}
		}
	}
	sheet, err := book.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	preview, err := service.Preview(ctx, 1, sheet.Bytes(), bytes.NewReader(archive.Bytes()), int64(archive.Len()))
	if err != nil || preview.Count != 2 || preview.ImageCounts["gallery"] != 2 || preview.ImageCounts["common"] != 4 || preview.ImageCounts["en"] != 2 {
		t.Fatalf("unexpected preview %+v: %v", preview, err)
	}
	codes, err := service.Confirm(ctx, 1, preview.Token, false)
	if err != nil || len(codes) != 2 {
		t.Fatalf("confirm: %v %v", codes, err)
	}
	var mediaCount int64
	if err := db.Model(&Media{}).Count(&mediaCount).Error; err != nil || mediaCount != 3 {
		t.Fatalf("media count %d: %v", mediaCount, err)
	}
	if err := service.SetPublished(ctx, []Change{{Code: codes[0], Version: 1}}, true); err != nil {
		t.Fatal(err)
	}
	item, err := service.Detail(ctx, codes[0])
	if err != nil || len(item.DetailImages["common"]) != 2 || len(item.DetailImages["en"]) != 1 ||
		item.DetailImages["common"][1] != item.DetailImages["en"][0] {
		t.Fatalf("unexpected detail %+v: %v", item, err)
	}
}
