package portalproduct

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/xuri/excelize/v2"
	"golang.org/x/text/encoding/simplifiedchinese"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const MaxArchiveBytes = 100 << 20
const MaxSpreadsheetBytes = 4 << 20

const maxImportProducts = 100
const legacyColumnCount = 9

var columnsWithCode = [...]string{
	"分类", "产品编号", "中文名", "封面文件名", "英文名", "俄文名", "型号", "简介", "排序",
	"英文型号", "俄文型号", "英文简介", "俄文简介", "附图1文件名", "附图2文件名",
}

var detailColumns = []string{"通用详情图", "中文详情图", "英文详情图", "俄文详情图"}
var templateColumns = slices.Concat(columnsWithCode[:1], columnsWithCode[2:], detailColumns)

type RowIssue struct {
	Row     int    `json:"row"`
	Message string `json:"message"`
}

type Preview struct {
	ImageCounts map[string]int `json:"image_counts,omitempty" extensions:"x-optional"`
	Token       string         `json:"token"`
	Codes       []string       `json:"codes"`
	Count       int            `json:"count"`
	Issues      []RowIssue     `json:"issues"`
}

type importBatch struct {
	ID        string `gorm:"primaryKey"`
	Actor     int
	Draft     []Product `gorm:"serializer:json;type:jsonb"`
	Result    []string  `gorm:"serializer:json;type:jsonb"`
	ExpiresAt time.Time
}

func (importBatch) TableName() string { return "portal_product_imports" }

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
	rows := make([][]string, 0, maxImportProducts+1)
	for iter.Next() {
		if len(rows) >= maxImportProducts+1 {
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
	var headers []string
	switch columnCount {
	case legacyColumnCount, 13, len(columnsWithCode):
		headers = columnsWithCode[:columnCount]
	case len(columnsWithCode) - 1, len(templateColumns):
		headers = templateColumns[:columnCount]
	default:
		return nil, InputError("Excel 列名或顺序与模板不符")
	}
	for i, title := range headers {
		if strings.TrimSpace(rows[0][i]) != title {
			return nil, InputError("Excel 列名或顺序与模板不符")
		}
	}
	for i, row := range rows[1:] {
		row = row[:min(len(row), columnCount)]
		if (columnCount == len(templateColumns) || columnCount == len(columnsWithCode)-1) && len(row) > 0 {
			row = slices.Insert(row, 1, "")
		}
		rows[i+1] = row
	}
	return rows[1:], nil
}

func indexArchive(reader io.ReaderAt, size int64, rows [][]string) (map[string]*zip.File, error) {
	archive, err := zip.NewReader(reader, size)
	if err != nil {
		return nil, InputError("无法读取图片 ZIP")
	}
	if len(archive.File) > 2000 {
		return nil, InputError("ZIP 最多包含 2000 个图片文件")
	}
	files := make(map[string]*zip.File, len(archive.File))
	var total uint64
	for _, file := range archive.File {
		name := file.Name
		if !utf8.ValidString(name) {
			decoded, err := simplifiedchinese.GBK.NewDecoder().String(name)
			if err != nil || strings.ContainsRune(decoded, utf8.RuneError) {
				return nil, InputError("无法识别 ZIP 文件名编码，请使用 UTF-8 或 GBK 重新压缩")
			}
			name = decoded
		}
		if !file.Mode().IsRegular() || name != path.Base(name) || strings.ContainsAny(name, "\\:") || name == "." || name == ".." {
			return nil, InputError("请将普通图片文件平铺在 ZIP 根目录")
		}
		if _, exists := files[name]; exists {
			return nil, archiveIssue(rows, name, "ZIP 中有同名文件")
		}
		switch strings.ToLower(path.Ext(name)) {
		case ".jpg", ".jpeg", ".png":
		default:
			return nil, archiveIssue(rows, name, "ZIP 中含有不支持的图片文件")
		}
		if file.UncompressedSize64 > MaxImageBytes {
			return nil, archiveIssue(rows, name, "图片超过 8 MB")
		}
		total += file.UncompressedSize64
		if total > MaxArchiveBytes {
			return nil, InputError("ZIP 解压后超过 100 MB")
		}
		files[name] = file
	}
	return files, nil
}

func archiveMedia(file *zip.File) (pendingMedia, error) {
	reader, err := file.Open()
	if err != nil {
		return pendingMedia{}, InputError("无法解压图片")
	}
	defer func() { _ = reader.Close() }()
	content, err := io.ReadAll(io.LimitReader(reader, MaxImageBytes+1))
	if err != nil {
		return pendingMedia{}, InputError("图片损坏")
	}
	return newMedia(content)
}

func (s *Service) Preview(ctx context.Context, actor int, sheet []byte, archive io.ReaderAt, size int64) (Preview, error) {
	rows, err := readRows(sheet)
	if err != nil {
		return Preview{}, err
	}
	files, err := indexArchive(archive, size, rows)
	if err != nil {
		var issue *archiveRowError
		if errors.As(err, &issue) {
			return Preview{Codes: []string{}, Issues: []RowIssue{issue.RowIssue}}, nil
		}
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
	preview := Preview{ImageCounts: map[string]int{}, Codes: []string{}, Issues: []RowIssue{}}
	products := make([]Product, 0, len(rows))
	images := make(map[string]pendingMedia)
	for index, row := range rows {
		var cells [len(columnsWithCode) + len(detailKeys)]string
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
		if err := importPhotos(&fields, [3]string{cells[3], cells[13], cells[14]}, files, images); err != nil {
			issue(err.Error())
			continue
		}
		if err := importDetails(&fields, cells[len(columnsWithCode):], files, images); err != nil {
			issue(err.Error())
			continue
		}
		for _, id := range []string{fields.Cover, fields.Image2, fields.Image3} {
			if id != "" {
				preview.ImageCounts["gallery"]++
			}
		}
		for key, ids := range fields.DetailImages {
			preview.ImageCounts[key] += len(ids)
		}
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
	// 预检通过后才落对象存储：校验阶段（上面）不写任何对象，避免拿着废图占回收名额。
	// 存对象是逐张的，失败时把本轮已经写进去的对象尽力删掉，删不掉的留给前缀差集回收。
	stored := make([]string, 0, len(images))
	rollbackObjects := func() {
		for _, url := range stored {
			_ = s.files.DeleteWithContext(ctx, url)
		}
	}
	for _, name := range sortedImageNames(images) {
		image := images[name]
		if err := s.storeMedia(&image); err != nil {
			rollbackObjects()
			return Preview{}, err
		}
		images[name] = image
		stored = append(stored, image.StorageURL)
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		for _, name := range sortedImageNames(images) {
			image := images[name]
			if err := tx.Create(&image.Media).Error; err != nil {
				return err
			}
		}
		return tx.Create(&batch).Error
	})
	if err != nil {
		rollbackObjects()
	}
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
		// 与媒体回收互斥：本批次引用的图片在事务内先加共享锁并确认都还在（预览到确认之间
		// 可能隔了 30 分钟，期间回收任务可能已把未过期批次不含的旧图清走——本批次受保护）。
		allIDs := make([]string, 0, len(batch.Draft))
		for _, product := range batch.Draft {
			allIDs = append(allIDs, mediaIDsOf(product.Draft)...)
		}
		if err := lockMedia(tx, allIDs); err != nil {
			return err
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

func importPhotos(fields *Fields, names [3]string, files map[string]*zip.File, images map[string]pendingMedia) error {
	if names[0] == "" {
		return InputError("请填写封面文件名")
	}
	if err := validatePhotos(names[0], names[1], names[2]); err != nil {
		return err
	}
	slots := [3]*string{&fields.Cover, &fields.Image2, &fields.Image3}
	for i, name := range names {
		if name == "" {
			break
		}
		id, err := resolvePhoto(name, [3]string{"封面", "附图1", "附图2"}[i], files, images)
		if err != nil {
			return err
		}
		*slots[i] = id
	}
	return nil
}

// sortedImageNames 按文件名排序批量图片：写对象与落库用同一顺序，失败回滚与测试断言可预期。
func sortedImageNames(images map[string]pendingMedia) []string {
	names := make([]string, 0, len(images))
	for name := range images {
		names = append(names, name)
	}
	slices.Sort(names)
	return names
}
