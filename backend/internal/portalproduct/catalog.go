package portalproduct

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

var ErrConflict = errors.New("产品已变更或编号已存在，请刷新后重试")
var ErrNotFound = errors.New("产品或图片不存在")

type InputError string

func (e InputError) Error() string { return string(e) }

type Category struct {
	Key      string `json:"key"`
	Parent   string `json:"parent"`
	Name     string `json:"name"`
	EN       string `json:"en"`
	RU       string `json:"ru"`
	Order    int    `json:"order"`
	MallID   string `json:"mall_id,omitempty" extensions:"x-optional"`
	MallName string `json:"mall_name,omitempty" extensions:"x-optional"`
}

type Fields struct {
	Rich          *RichDocument       `json:"description_rich,omitempty" extensions:"x-optional"`
	RichEN        *RichDocument       `json:"description_rich_en,omitempty" extensions:"x-optional"`
	RichRU        *RichDocument       `json:"description_rich_ru,omitempty" extensions:"x-optional"`
	Category      string              `json:"category"`
	NameZH        string              `json:"name_zh"`
	NameEN        string              `json:"name_en"`
	NameRU        string              `json:"name_ru"`
	Model         string              `json:"model"`
	Description   string              `json:"description"`
	ModelEN       string              `json:"model_en,omitempty" extensions:"x-optional"`
	ModelRU       string              `json:"model_ru,omitempty" extensions:"x-optional"`
	DescriptionEN string              `json:"description_en,omitempty" extensions:"x-optional"`
	DescriptionRU string              `json:"description_ru,omitempty" extensions:"x-optional"`
	Cover         string              `json:"cover"`
	Image2        string              `json:"image2,omitempty" extensions:"x-optional"`
	Image3        string              `json:"image3,omitempty" extensions:"x-optional"`
	DetailImages  map[string][]string `json:"detail_images,omitempty" extensions:"x-optional"`
	Order         int                 `json:"sort_order"`
}

type Product struct {
	Code      string    `json:"code" gorm:"primaryKey"`
	Draft     Fields    `json:"draft" gorm:"serializer:json;type:jsonb"`
	Live      Fields    `json:"live" gorm:"serializer:json;type:jsonb"`
	Published bool      `json:"published"`
	Version   int       `json:"version"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (Product) TableName() string { return "portal_products" }

type Media struct {
	ID         string `gorm:"primaryKey"`
	Type       string
	StorageURL string
	ByteSize   int64
	CreatedAt  time.Time
}

func (Media) TableName() string { return "portal_product_media" }

type PublicProduct struct {
	Rich            *RichDocument            `json:"description_rich,omitempty" extensions:"x-optional"`
	RichI18n        map[string]*RichDocument `json:"description_rich_i18n,omitempty" extensions:"x-optional"`
	Code            string                   `json:"id"`
	Category        string                   `json:"category"`
	Name            map[string]string        `json:"name"`
	Model           string                   `json:"model"`
	Description     string                   `json:"description"`
	ModelI18n       map[string]string        `json:"model_i18n"`
	DescriptionI18n map[string]string        `json:"description_i18n"`
	Image           string                   `json:"image"`
	DetailImages    map[string][]string      `json:"detail_images,omitempty" extensions:"x-optional"`
	Images          []string                 `json:"images,omitempty" extensions:"x-optional"`
}

type Change struct {
	Code    string `json:"code"`
	Version int    `json:"version"`
}

type Service struct {
	db    *gorm.DB
	files MediaFiles
}

// New 构造官网产品服务。files 是图片对象存储端口（生产由 *filestore.FileStore 实现）；
// 为 nil 时上传直接报存储未配置，读取只能走遗留的 content 列。
func New(db *gorm.DB, files MediaFiles) *Service { return &Service{db: db, files: files} }

func fieldsJSON(fields Fields) string {
	data, _ := json.Marshal(fields)
	return string(data)
}

var codePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)

func normalize(code string, fields *Fields, allowAutomatic bool) (string, error) {
	code = strings.ToLower(strings.TrimSpace(code))
	if (code != "" || !allowAutomatic) && !codePattern.MatchString(code) {
		return "", InputError("产品编号须为 1–64 个英文字母、数字、横线或下划线，并以字母或数字开头")
	}
	if category := categoriesByKey[fields.Category]; category.Parent == "" {
		return "", InputError("请选择有效的产品分类")
	}
	if err := validatePhotos(fields.Cover, fields.Image2, fields.Image3); err != nil {
		return "", err
	}
	fields.NameZH = strings.TrimSpace(fields.NameZH)
	fields.NameEN = strings.TrimSpace(fields.NameEN)
	fields.NameRU = strings.TrimSpace(fields.NameRU)
	fields.Model = strings.TrimSpace(fields.Model)
	if err := fields.normalizeRich(); err != nil {
		return "", err
	}
	fields.Description = strings.TrimSpace(fields.Description)
	fields.ModelEN = strings.TrimSpace(fields.ModelEN)
	fields.ModelRU = strings.TrimSpace(fields.ModelRU)
	fields.DescriptionEN = strings.TrimSpace(fields.DescriptionEN)
	fields.DescriptionRU = strings.TrimSpace(fields.DescriptionRU)
	if utf8.RuneCountInString(fields.NameZH) > 160 || utf8.RuneCountInString(fields.NameEN) > 160 ||
		utf8.RuneCountInString(fields.NameRU) > 160 || utf8.RuneCountInString(fields.Model) > 100 ||
		utf8.RuneCountInString(fields.ModelEN) > 100 || utf8.RuneCountInString(fields.ModelRU) > 100 ||
		utf8.RuneCountInString(fields.Description) > 2000 || utf8.RuneCountInString(fields.DescriptionEN) > 2000 ||
		utf8.RuneCountInString(fields.DescriptionRU) > 2000 || fields.Order < 0 || fields.Order > 1000000 {
		return "", InputError("检查名称、型号、简介长度及排序值")
	}
	return code, nil
}

func (s *Service) Save(ctx context.Context, code string, version int, fields Fields) (Product, error) {
	code, err := normalize(code, &fields, version == 0)
	if err != nil {
		return Product{}, err
	}
	db := s.db.WithContext(ctx)
	if strings.HasPrefix(fields.Cover, "/") {
		if version == 0 {
			return Product{}, InputError("封面图片不存在")
		}
		var matching int64
		err := db.Model(&Product{}).
			Where("code = ? AND (draft->>'cover' = ? OR live->>'cover' = ?)", code, fields.Cover, fields.Cover).
			Count(&matching).Error
		if err != nil {
			return Product{}, err
		}
		if matching == 0 {
			return Product{}, InputError("封面图片不存在")
		}
	}
	if err := validateDetails(db, fields.DetailImages); err != nil {
		return Product{}, err
	}
	for _, id := range []string{fields.Cover, fields.Image2, fields.Image3} {
		if id == "" || (id == fields.Cover && strings.HasPrefix(id, "/")) {
			continue
		}
		if err := ensureMediaExists(db, id); err != nil {
			return Product{}, err
		}
	}
	if version == 0 {
		product := Product{Code: code, Draft: fields, Version: 1}
		if err := db.Transaction(func(tx *gorm.DB) error {
			if err := lockMedia(tx, mediaIDsOf(fields)); err != nil {
				return err
			}
			if err := createProduct(tx, &product, nil); err != nil {
				return err
			}
			return enqueueTranslations(tx, []Product{product}, []string{product.Code}, time.Now())
		}); err != nil {
			return Product{}, err
		}
		return product, nil
	}
	var product Product
	err = db.Transaction(func(tx *gorm.DB) error {
		if err := lockMedia(tx, mediaIDsOf(fields)); err != nil {
			return err
		}
		return saveTranslatedDraft(tx, code, version, fields, &product)
	})
	return product, err
}

func (s *Service) SetPublished(ctx context.Context, changes []Change, publish bool) error {
	if len(changes) == 0 || len(changes) > 100 {
		return InputError("请选择 1–100 款产品")
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, change := range changes {
			var product Product
			if err := tx.First(&product, "code = ?", change.Code).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return ErrConflict
				}
				return err
			}
			if product.Version != change.Version {
				return ErrConflict
			}
			values := map[string]any{"published": publish, "version": gorm.Expr("version + 1")}
			if publish {
				if product.Draft.NameZH == "" || product.Draft.Cover == "" {
					return InputError(fmt.Sprintf("%s 缺少中文名称或封面", product.Code))
				}
				if err := product.Draft.normalizeRich(); err != nil {
					return err
				}
				values["live"] = fieldsJSON(product.Draft)
			}
			result := tx.Model(&Product{}).Where("code = ? AND version = ?", change.Code, change.Version).Updates(values)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrConflict
			}
		}
		return nil
	})
}

func (s *Service) Public(ctx context.Context, category string) ([]PublicProduct, error) {
	return s.public(ctx, category, false)
}

func productTranslations(zh, en, ru string) map[string]string {
	return map[string]string{"zh": zh, "en": cmp.Or(en, zh), "ru": cmp.Or(ru, zh)}
}

func (s *Service) public(ctx context.Context, category string, descendants bool) ([]PublicProduct, error) {
	var products []Product
	query := s.db.WithContext(ctx).Select("code", "live").Where("published = true")
	if category != "" {
		keys := []string{category}
		if descendants {
			keys = categorySubtree(category)
		}
		query = query.Where("live->>'category' IN ?", keys)
	}
	err := query.Order("CAST(live->>'sort_order' AS INTEGER), code").Find(&products).Error
	if err != nil {
		return nil, err
	}
	items := make([]PublicProduct, 0, len(products))
	for _, product := range products {
		if item, ok := publicProduct(product); ok {
			items = append(items, item)
		}
	}
	return items, nil
}

func publicProduct(product Product) (PublicProduct, bool) {
	fields := product.Live
	var images []string
	for _, id := range []string{fields.Cover, fields.Image2, fields.Image3} {
		if id == "" {
			continue
		}
		if !strings.HasPrefix(id, "/") {
			id = "/api/portal/product-images/" + id
		}
		images = append(images, id)
	}
	if len(images) == 0 {
		return PublicProduct{}, false
	}
	return PublicProduct{
		Code: product.Code, Category: fields.Category,
		Name:  productTranslations(fields.NameZH, fields.NameEN, fields.NameRU),
		Model: fields.Model, Description: fields.Description,
		ModelI18n:       productTranslations(fields.Model, fields.ModelEN, fields.ModelRU),
		DescriptionI18n: productTranslations(fields.Description, fields.DescriptionEN, fields.DescriptionRU),
		Image:           images[0],
		Images:          images,
	}, true
}
