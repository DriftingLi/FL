package portalproduct

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const MaxArchiveBytes = 100 << 20
const MaxSpreadsheetBytes = 4 << 20

const legacyColumnCount = 9

var templateColumns = [...]string{
	"分类", "产品编号", "中文名", "封面文件名", "英文名", "俄文名", "型号", "简介", "排序",
	"英文型号", "俄文型号", "英文简介", "俄文简介",
}

type RowIssue struct {
	Row     int    `json:"row"`
	Message string `json:"message"`
}

type Preview struct {
	Token  string     `json:"token"`
	Codes  []string   `json:"codes"`
	Count  int        `json:"count"`
	Issues []RowIssue `json:"issues"`
}

type importBatch struct {
	ID        string `gorm:"primaryKey"`
	Actor     int
	Draft     []Product `gorm:"serializer:json;type:jsonb"`
	Result    []string  `gorm:"serializer:json;type:jsonb"`
	ExpiresAt time.Time
}

func (importBatch) TableName() string { return "portal_product_imports" }

func Template() ([]byte, error) {
	book := excelize.NewFile()
	defer func() { _ = book.Close() }()
	if err := book.SetSheetName("Sheet1", "产品"); err != nil {
		return nil, err
	}
	columns := templateColumns[:]
	if err := book.SetSheetRow("产品", "A1", &columns); err != nil {
		return nil, err
	}
	if err := book.SetColWidth("产品", "J", "K", 18); err != nil {
		return nil, err
	}
	if err := book.SetColWidth("产品", "L", "M", 26); err != nil {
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
	buffer, err := book.WriteToBuffer()
	if err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

func readRows(sheet []byte) ([][]string, error) {
	book, err := excelize.OpenReader(bytes.NewReader(sheet), excelize.Options{UnzipSizeLimit: 24 << 20, UnzipXMLSizeLimit: 4 << 20})
	if err != nil {
		return nil, InputError("无法读取 Excel，请使用导入模板")
	}
	defer func() { _ = book.Close() }()
	iter, err := book.Rows("产品")
	if err != nil {
		return nil, InputError("Excel 缺少「产品」工作表")
	}
	defer func() { _ = iter.Close() }()
	rows := make([][]string, 0, 101)
	for iter.Next() {
		if len(rows) >= 101 {
			return nil, InputError("每批最多导入 100 款产品")
		}
		columns, err := iter.Columns()
		if err != nil {
			return nil, InputError("无法读取 Excel 数据行")
		}
		rows = append(rows, columns)
	}
	if iter.Error() != nil || len(rows) < 2 {
		return nil, InputError("请使用模板并填写至少一款产品")
	}
	columnCount := len(rows[0])
	if columnCount != legacyColumnCount && columnCount != len(templateColumns) {
		return nil, InputError("Excel 列名或顺序与模板不符")
	}
	for i, title := range templateColumns[:columnCount] {
		if strings.TrimSpace(rows[0][i]) != title {
			return nil, InputError("Excel 列名或顺序与模板不符")
		}
	}
	for i, row := range rows[1:] {
		rows[i+1] = row[:min(len(row), columnCount)]
	}
	return rows[1:], nil
}

func indexArchive(reader io.ReaderAt, size int64) (map[string]*zip.File, error) {
	archive, err := zip.NewReader(reader, size)
	if err != nil {
		return nil, InputError("无法读取图片 ZIP")
	}
	if len(archive.File) > 100 {
		return nil, InputError("ZIP 最多包含 100 个图片文件")
	}
	files := make(map[string]*zip.File, len(archive.File))
	var total uint64
	for _, file := range archive.File {
		name := file.Name
		if !file.Mode().IsRegular() || name != path.Base(name) || strings.ContainsAny(name, "\\:") || name == "." || name == ".." {
			return nil, InputError("请将普通图片文件平铺在 ZIP 根目录")
		}
		if _, exists := files[name]; exists {
			return nil, InputError("ZIP 中有同名文件：" + name)
		}
		switch strings.ToLower(path.Ext(name)) {
		case ".jpg", ".jpeg", ".png":
		default:
			return nil, InputError("ZIP 中含有不支持的图片文件：" + name)
		}
		if file.UncompressedSize64 > MaxImageBytes {
			return nil, InputError("图片超过 8 MB：" + name)
		}
		total += file.UncompressedSize64
		if total > MaxArchiveBytes {
			return nil, InputError("ZIP 解压后超过 100 MB")
		}
		files[name] = file
	}
	return files, nil
}

func archiveMedia(file *zip.File) (Media, error) {
	reader, err := file.Open()
	if err != nil {
		return Media{}, InputError("无法解压封面图片")
	}
	defer func() { _ = reader.Close() }()
	content, err := io.ReadAll(io.LimitReader(reader, MaxImageBytes+1))
	if err != nil {
		return Media{}, InputError("封面图片损坏")
	}
	return newMedia(content)
}

func (s *Service) Preview(ctx context.Context, actor int, sheet []byte, archive io.ReaderAt, size int64) (Preview, error) {
	rows, err := readRows(sheet)
	if err != nil {
		return Preview{}, err
	}
	files, err := indexArchive(archive, size)
	if err != nil {
		return Preview{}, err
	}
	db := s.db.WithContext(ctx)
	var taken []string
	if err := db.Model(&Product{}).Pluck("code", &taken).Error; err != nil {
		return Preview{}, err
	}
	seen := make(map[string]bool, len(taken)+len(rows))
	for _, code := range taken {
		seen[code] = true
	}
	preview := Preview{Codes: []string{}, Issues: []RowIssue{}}
	products := make([]Product, 0, len(rows))
	images := make(map[string]Media)
	for index, row := range rows {
		var cells [len(templateColumns)]string
		for i, cell := range row {
			if i < len(cells) {
				cells[i] = strings.TrimSpace(cell)
			}
		}
		if strings.Join(cells[:], "") == "" {
			continue
		}
		issue := func(message string) {
			preview.Issues = append(preview.Issues, RowIssue{Row: index + 2, Message: message})
		}
		category, err := importCategory(cells[0])
		if err != nil {
			issue(err.Error())
			continue
		}
		fields := Fields{
			Category: category, NameZH: cells[2], NameEN: cells[4], NameRU: cells[5],
			Model: cells[6], Description: cells[7], ModelEN: cells[9], ModelRU: cells[10],
			DescriptionEN: cells[11], DescriptionRU: cells[12],
		}
		if cells[8] != "" {
			fields.Order, err = strconv.Atoi(cells[8])
			if err != nil {
				issue("排序须为整数")
				continue
			}
		}
		code, err := normalize(cells[1], &fields, true)
		if err != nil {
			issue(err.Error())
			continue
		}
		if code != "" {
			if seen[code] {
				issue("产品编号重复：" + code)
				continue
			}
			seen[code] = true
		}
		if fields.NameZH == "" {
			issue("请填写中文名")
			continue
		}
		file := files[cells[3]]
		if file == nil {
			issue("ZIP 中找不到封面：" + cells[3])
			continue
		}
		image, ok := images[cells[3]]
		if !ok {
			image, err = archiveMedia(file)
			if err != nil {
				issue(err.Error())
				continue
			}
			images[cells[3]] = image
		}
		fields.Cover = image.ID
		products = append(products, Product{Code: code, Draft: fields, Version: 1})
		if code != "" {
			preview.Codes = append(preview.Codes, code)
		}
	}
	preview.Count = len(products)
	if len(preview.Issues) > 0 {
		return preview, nil
	}
	if len(products) == 0 {
		return Preview{}, InputError("Excel 没有产品数据")
	}
	preview.Token = uuid.NewString()
	batch := importBatch{ID: preview.Token, Actor: actor, Draft: products, ExpiresAt: time.Now().Add(30 * time.Minute)}
	err = db.Transaction(func(tx *gorm.DB) error {
		for _, image := range images {
			if err := tx.Create(&image).Error; err != nil {
				return err
			}
		}
		return tx.Create(&batch).Error
	})
	return preview, err
}

func (s *Service) Confirm(ctx context.Context, actor int, token string, autoTranslate bool) ([]string, error) {
	if _, err := uuid.Parse(token); err != nil {
		return nil, ErrNotFound
	}
	var codes []string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var batch importBatch
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&batch, "id = ? AND actor = ?", token, actor).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if len(batch.Result) > 0 {
			codes = batch.Result
			return nil
		}
		if time.Now().After(batch.ExpiresAt) {
			return InputError("预检已过期，请重新上传")
		}
		explicitCodes := make(map[string]bool, len(batch.Draft))
		for _, product := range batch.Draft {
			if product.Code != "" {
				explicitCodes[product.Code] = true
			}
		}
		codes = make([]string, len(batch.Draft))
		for i, product := range batch.Draft {
			if product.Code == "" {
				if err := createProduct(tx, &product, explicitCodes); err != nil {
					return err
				}
				codes[i] = product.Code
			}
		}
		for i, product := range batch.Draft {
			if product.Code != "" {
				if err := createProduct(tx, &product, nil); err != nil {
					return err
				}
				codes[i] = product.Code
			}
		}
		if autoTranslate {
			if err := enqueueTranslations(tx, batch.Draft, codes, time.Now()); err != nil {
				return err
			}
		}
		return tx.Model(&batch).Select("result").Updates(importBatch{Result: codes}).Error
	})
	return codes, err
}
