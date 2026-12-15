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

	"forklift-training/internal/filestore"
	"forklift-training/internal/storage"
)

// MaxImageBytes 单张图片的源文件上限（含批量导入 ZIP 内的单张）；转换后 WebP 通常远小于该值。
const MaxImageBytes = 8 << 20

// MediaFiles 官网产品图片的对象存储端口：保存（经 sidecar 转 WebP）、读回、删除、按前缀列举。
// 生产由 *filestore.FileStore 实现；测试可用内存替身。
type MediaFiles interface {
	SaveImage(content []byte, filename, subfolder string) (filestore.SavedFile, error)
	Read(fileURL string) ([]byte, string, error)
	DeleteWithContext(ctx context.Context, fileURL string) error
	ListWithInfoWithContext(ctx context.Context, prefix string) ([]storage.FileInfo, error)
}

// ErrMediaStorageUnconfigured 存储后端未装配：上传必须失败而不是静默落回 PG。
var ErrMediaStorageUnconfigured = errors.New("图片存储未配置")

// newMedia 校验源图片（大小、JPEG/PNG、尺寸与像素上限），返回带 ID 与原始字节的媒体。
// 此时字节还只在内存里：落对象存储由 storeMedia 负责（手动上传与批量导入共用）。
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

// mediaFilename 源图在对象存储里的文件名：用媒体 ID 作 basename，扩展名来自检测到的真实类型。
func mediaFilename(id, kind string) string {
	if kind == "image/jpeg" {
		return id + ".jpg"
	}
	return id + ".png"
}

// storeMedia 把内存中的源图写到对象存储（FileStore.SaveImage 会经 sidecar 转 WebP，失败或变大则保留原格式），
// 并把 Media 改成落库形态：Type/StorageURL/ByteSize 就位，Content 清空（字节不再进 PG）。
func (s *Service) storeMedia(media *Media) error {
	if s.files == nil {
		return ErrMediaStorageUnconfigured
	}
	saved, err := s.files.SaveImage(media.Content, mediaFilename(media.ID, media.Type), filestore.PortalProductImageDirPrefix)
	if err != nil {
		return err
	}
	media.StorageURL = saved.URL
	media.Type = saved.ContentType
	media.ByteSize = int64(saved.Size)
	media.Content = nil
	return nil
}

// Upload 保存一张产品图片：校验 → 转 WebP 写对象存储 → 插媒体行。
// 落库失败时尽力删掉刚写的对象；删不掉留给前缀差集回收任务。
func (s *Service) Upload(ctx context.Context, content []byte) (string, error) {
	image, err := newMedia(content)
	if err != nil {
		return "", err
	}
	if err := s.storeMedia(&image); err != nil {
		return "", err
	}
	if err := s.db.WithContext(ctx).Create(&image).Error; err != nil {
		if s.files != nil && image.StorageURL != "" {
			_ = s.files.DeleteWithContext(ctx, image.StorageURL)
		}
		return "", err
	}
	return image.ID, nil
}

// Image 读取媒体元数据。public=true 时只认已发布产品 live 里的引用；
// 对象存储形态不再把字节读进内存（遗留行回退读 content，供回填前双读）。
func (s *Service) Image(ctx context.Context, id string, public bool) (Media, error) {
	if _, err := uuid.Parse(id); err != nil {
		return Media{}, ErrNotFound
	}
	var media Media
	// 一次查询取全行：对象形态的 content 为 NULL，遗留行仍带 content（回填前的双读）。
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
	if err != nil {
		return Media{}, err
	}
	if media.StorageURL == "" && len(media.Content) == 0 {
		return Media{}, ErrNotFound
	}
	return media, nil
}

// ImageContent 取回图片字节：对象存储形态经 FileStore 读对象（后台私有预览用），
// 遗留行直接返回 PG 里的 content。
func (s *Service) ImageContent(ctx context.Context, media Media) ([]byte, string, error) {
	if media.StorageURL == "" {
		return media.Content, media.Type, nil
	}
	if s.files == nil {
		return nil, "", ErrMediaStorageUnconfigured
	}
	content, mime, err := s.files.Read(media.StorageURL)
	if err != nil {
		return nil, "", err
	}
	if mime == "" || mime == "application/octet-stream" {
		mime = media.Type
	}
	return content, mime, nil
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
