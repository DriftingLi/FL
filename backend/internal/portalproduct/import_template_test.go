package portalproduct

import (
	"bytes"
	"fmt"
	"slices"
	"testing"

	"github.com/xuri/excelize/v2"
)

func TestTemplateCategoryDropdown(t *testing.T) {
	data, err := Template()
	if err != nil {
		t.Fatal(err)
	}
	book, err := excelize.OpenReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	rules, err := book.GetDataValidations("产品")
	if err != nil || len(rules) != 1 || rules[0].Type != "list" || rules[0].Sqref != "A2:A101" || rules[0].ShowDropDown {
		t.Fatalf("category dropdown: %v %v", rules, err)
	}
	rows, err := book.GetRows("分类")
	if err != nil || len(rows) < 2 || len(rows[0]) != 2 || rows[0][1] != "分类编号" {
		t.Fatalf("category list: %v", err)
	}
	names := book.GetDefinedName()
	if len(names) != 1 || names[0].Name != rules[0].Formula1 || names[0].RefersTo != fmt.Sprintf("'分类'!$A$2:$A$%d", len(rows)) {
		t.Fatalf("dropdown source: %+v", names)
	}
	seen := map[string]bool{}
	for _, row := range rows[1:] {
		if len(row) != 2 {
			t.Fatalf("unexpected columns: %v", row)
		}
		key, err := importCategory(row[0])
		if err != nil || key != row[1] || seen[key] || categoryPath(categoriesByKey[key]) != row[0] {
			t.Fatalf("invalid category %q: %v", row[0], err)
		}
		seen[key] = true
	}
	for _, c := range Categories {
		if c.Parent != "" && !seen[c.Key] {
			t.Errorf("missing %s", c.Key)
		}
	}
}

func TestTemplateAutomaticNumber(t *testing.T) {
	data, err := Template()
	if err != nil {
		t.Fatal(err)
	}
	book, err := excelize.OpenReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	row := []string{"工程机械 > 专用车辆 > 矿用自卸车", "自卸车", "车.png", "Truck", "Самосвал", "NTE", "简介", "3", "model", "модель", "description", "описание", "左.png", "右.png"}
	if err := book.SetSheetRow("产品", "A2", &row); err != nil {
		t.Fatal(err)
	}
	buf, err := book.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	rows, err := readRows(buf.Bytes())
	if err != nil || len(rows) != 1 || len(rows[0]) != 15 || rows[0][1] != "" || rows[0][0] != row[0] || !slices.Equal(rows[0][2:], row[1:]) {
		t.Fatalf("unexpected fields: %v %v", rows, err)
	}
}
