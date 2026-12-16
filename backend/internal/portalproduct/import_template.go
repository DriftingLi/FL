package portalproduct

import (
	"fmt"

	"github.com/xuri/excelize/v2"
)

func Template() ([]byte, error) {
	book := excelize.NewFile()
	defer func() { _ = book.Close() }()
	if err := book.SetSheetName("Sheet1", "产品"); err != nil {
		return nil, err
	}
	columns := templateColumns
	if err := book.SetSheetRow("产品", "A1", &columns); err != nil {
		return nil, err
	}
	if _, err := book.NewSheet("分类"); err != nil {
		return nil, err
	}
	header := []string{"完整分类路径", "分类编号"}
	if err := book.SetSheetRow("分类", "A1", &header); err != nil {
		return nil, err
	}
	row := 2
	for _, category := range Categories {
		if category.Parent == "" {
			continue
		}
		entry := []string{categoryPath(category), category.Key}
		if err := book.SetSheetRow("分类", fmt.Sprintf("A%d", row), &entry); err != nil {
			return nil, err
		}
		row++
	}
	if err := formatImportTemplate(book, row-1); err != nil {
		return nil, err
	}
	buffer, err := book.WriteToBuffer()
	if err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

func formatImportTemplate(book *excelize.File, lastCategory int) error {
	const source = "ProductCategoryPaths"
	if err := book.SetDefinedName(&excelize.DefinedName{Name: source, RefersTo: fmt.Sprintf("'分类'!$A$2:$A$%d", lastCategory)}); err != nil {
		return err
	}
	list := excelize.NewDataValidation(true)
	list.SetSqref(fmt.Sprintf("A2:A%d", maxImportProducts+1))
	list.SetSqrefDropList(source)
	list.SetInput("选择产品分类", "请点击右侧下拉箭头，选择完整分类路径。")
	if err := book.AddDataValidation("产品", list); err != nil {
		return err
	}
	for _, col := range []struct {
		sheet, first, last string
		width              float64
	}{
		{"产品", "A", "A", 58}, {"产品", "B", "G", 26}, {"产品", "H", "H", 10},
		{"产品", "I", "J", 18}, {"产品", "K", "N", 26}, {"产品", "O", "R", 40}, {"分类", "A", "A", 58}, {"分类", "B", "B", 30},
	} {
		if err := book.SetColWidth(col.sheet, col.first, col.last, col.width); err != nil {
			return err
		}
	}
	style, err := book.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Color: "FFFFFF"},
		Fill:      excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"0F766E"}},
		Alignment: &excelize.Alignment{Vertical: "center", Horizontal: "center"},
	})
	if err != nil {
		return err
	}
	for sheet, last := range map[string]string{"产品": "R1", "分类": "B1"} {
		if err := book.SetCellStyle(sheet, "A1", last, style); err != nil {
			return err
		}
		if err := book.SetRowHeight(sheet, 1, 24); err != nil {
			return err
		}
		if err := book.SetPanes(sheet, &excelize.Panes{Freeze: true, YSplit: 1, TopLeftCell: "A2", ActivePane: "bottomLeft"}); err != nil {
			return err
		}
	}
	return nil
}
