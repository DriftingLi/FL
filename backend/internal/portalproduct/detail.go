package portalproduct

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

const maxDetailImages = 20

var detailKeys = [...]string{"common", "zh", "en", "ru"}

func validateDetails(db *gorm.DB, groups map[string][]string) error {
	all := map[string]bool{}
	for key, ids := range groups {
		switch key {
		case "common", "zh", "en", "ru":
		default:
			return InputError("无效的详情图语言")
		}
		if len(ids) > maxDetailImages {
			return InputError("每组最多 20 张详情图")
		}
		seen := map[string]bool{}
		for _, id := range ids {
			if uuid.Validate(id) != nil || seen[id] {
				return InputError("详情图片编号无效或重复")
			}
			all[id], seen[id] = true, true
		}
	}
	if len(all) == 0 {
		return nil
	}
	ids := make([]string, 0, len(all))
	for id := range all {
		ids = append(ids, id)
	}
	var count int64
	if err := db.Model(&Media{}).Where("id IN ?", ids).Count(&count).Error; err != nil {
		return err
	}
	if count != int64(len(ids)) {
		return InputError("详情图片不存在")
	}
	return nil
}

func (s *Service) Detail(ctx context.Context, code string) (PublicProduct, error) {
	var product Product
	err := s.db.WithContext(ctx).Select("code", "live").Where("published = true AND code = ?", code).First(&product).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return PublicProduct{}, ErrNotFound
	}
	if err != nil {
		return PublicProduct{}, err
	}
	item, ok := publicProduct(product)
	if !ok {
		return PublicProduct{}, ErrNotFound
	}
	item.Rich = product.Live.Rich
	if item.Rich != nil {
		if product.Live.DescriptionEN == "" {
			item.DescriptionI18n["en"] = ""
		}
		if product.Live.DescriptionRU == "" {
			item.DescriptionI18n["ru"] = ""
		}
	}
	if product.Live.RichEN != nil || product.Live.RichRU != nil {
		item.RichI18n = map[string]*RichDocument{}
		if product.Live.RichEN != nil {
			item.RichI18n["en"] = product.Live.RichEN
		}
		if product.Live.RichRU != nil {
			item.RichI18n["ru"] = product.Live.RichRU
		}
	}
	item.DetailImages = make(map[string][]string)
	for key, ids := range product.Live.DetailImages {
		for _, id := range ids {
			item.DetailImages[key] = append(item.DetailImages[key], "/api/portal/product-images/"+id)
		}
	}
	return item, nil
}
