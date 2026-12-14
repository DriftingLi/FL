package portalproduct

import (
	"bytes"
	"context"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

const MaxImageBytes = 8 << 20

func newMedia(content []byte) (Media, error) {
	if len(content) == 0 || len(content) > MaxImageBytes {
		return Media{}, InputError("图片须为 8 MB 以内")
	}
	kind := http.DetectContentType(content)
	if kind != "image/jpeg" && kind != "image/png" {
		return Media{}, InputError("图片须为 JPEG 或 PNG")
	}
	dim, _, err := image.DecodeConfig(bytes.NewReader(content))
	if err != nil || dim.Width < 1 || dim.Height < 1 || dim.Width > 10000 || dim.Height > 10000 || int64(dim.Width)*int64(dim.Height) > 40_000_000 {
		return Media{}, InputError("图片损坏或尺寸过大")
	}
	return Media{ID: uuid.NewString(), Type: kind, Content: content}, nil
}

func (s *Service) Upload(ctx context.Context, content []byte) (string, error) {
	image, err := newMedia(content)
	if err != nil {
		return "", err
	}
	return image.ID, s.db.WithContext(ctx).Create(&image).Error
}

func (s *Service) Image(ctx context.Context, id string, public bool) (Media, error) {
	if _, err := uuid.Parse(id); err != nil {
		return Media{}, ErrNotFound
	}
	var media Media
	query := s.db.WithContext(ctx).Where("id = ?", id)
	if public {
		detailMatch := "EXISTS (SELECT 1 FROM jsonb_each(live->'detail_images') AS detail WHERE detail.value @> jsonb_build_array(CAST(? AS text)))"
		if s.db.Name() == "sqlite" {
			detailMatch = "EXISTS (SELECT 1 FROM json_tree(live, '$.detail_images') WHERE atom = ?)"
		}
		query = query.Where("EXISTS (SELECT 1 FROM portal_products WHERE published = true AND (live->>'cover' = ? OR live->>'image2' = ? OR live->>'image3' = ? OR "+detailMatch+"))", id, id, id, id)
	}
	err := query.First(&media).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return Media{}, ErrNotFound
	}
	return media, err
}

func (s *Service) Counts(ctx context.Context) (map[string]int, error) {
	var rows []struct {
		Category string
		Count    int
	}
	err := s.db.WithContext(ctx).Raw("SELECT live->>'category' AS category, COUNT(*) AS count FROM portal_products WHERE published = true GROUP BY live->>'category'").Scan(&rows).Error
	counts := make(map[string]int, len(rows))
	for _, row := range rows {
		counts[row.Category] = row.Count
	}
	return counts, err
}

func validatePhotos(cover, second, third string) error {
	if (cover == "" && second != "") || (second == "" && third != "") {
		return InputError("请按封面、附图1、附图2的顺序填写图片")
	}
	if (second != "" && second == cover) || (third != "" && (third == cover || third == second)) {
		return InputError("同一产品的图片不能重复")
	}
	return nil
}
