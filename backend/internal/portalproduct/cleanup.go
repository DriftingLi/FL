package portalproduct

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"forklift-training/internal/filestore"
	"forklift-training/internal/storage"
)

// MediaOrphanTTL 孤儿媒体回收门槛：created_at 早于 now-TTL 且无人引用才会被删。
// 沿用 ADR-0027 的 24h 差集口径：刚上传/导入、还没挂到产品上的图片先留着。
const MediaOrphanTTL = 24 * time.Hour

// ImportBatchTTL 过期导入批次的保留时长（批次自身 30 分钟过期，过期后留一段时间再清）。
const ImportBatchTTL = 24 * time.Hour

// CleanupOptions 回收参数。Write=false 为 dry-run：只统计，不删任何行与对象。
type CleanupOptions struct {
	Write bool
	Now   time.Time
}

// CleanupReport 一轮回收的清点结果。
// DryRun 时各项都是「将清理」的数量，删掉的计数保持 0。
type CleanupReport struct {
	DryRun                 bool  `json:"dry_run"`
	ExpiredBatches         int   `json:"expired_batches"`
	ExpiredBatchesRemoved  int   `json:"expired_batches_removed"`
	OrphanMedia            int   `json:"orphan_media"`
	OrphanMediaBytes       int64 `json:"orphan_media_bytes"`
	OrphanMediaRowsRemoved int   `json:"orphan_media_rows_removed"`
	OrphanObjectsRemoved   int   `json:"orphan_objects_removed"`
	PrefixObjectsRemoved   int   `json:"prefix_objects_removed"`
	SkippedLegacy          int   `json:"skipped_legacy"`
	DeleteFailures         int   `json:"delete_failures"`
}

// CleanupMedia 一轮回收，分三段：
//  1. 删过期导入批次（expires_at 早于 now-24h）；
//  2. 删孤儿媒体行与对象：早于 now-24h、不被任何产品 draft/live 引用、也不被未过期导入批次引用；
//     先 FOR UPDATE 锁行并在同事务内重查引用，确认无引用后删对象再删行——对象删失败就回滚保留行，下轮重试；
//     没有 storage_url 的遗留行跳过（回填前不能按对象口径判断它是否被用）；
//  3. 对象前缀差集：以全部 media.storage_url 为引用集，回收前缀下 24h 前且无人引用的对象
//     （覆盖「对象已写、DB 行没落成」的残件）。引用集查不到/为空时整轮放弃。
//
// 任一阶段失败不拦其它阶段，第一处错误随报告返回；调用方（守护/命令）据此决定是否重试下一轮。
func (s *Service) CleanupMedia(ctx context.Context, opts CleanupOptions) (CleanupReport, error) {
	now := opts.Now
	if now.IsZero() {
		now = time.Now()
	}
	report := CleanupReport{DryRun: !opts.Write}
	var firstErr error
	record := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	record(s.cleanupExpiredBatches(ctx, now.Add(-ImportBatchTTL), opts.Write, &report))
	record(s.cleanupOrphanMedia(ctx, now, opts.Write, &report))
	record(s.cleanupOrphanObjects(ctx, now, opts.Write, &report))
	return report, firstErr
}

func (s *Service) cleanupExpiredBatches(ctx context.Context, cutoff time.Time, write bool, report *CleanupReport) error {
	db := s.db.WithContext(ctx)
	var count int64
	if err := db.Model(&importBatch{}).Where("expires_at < ?", cutoff).Count(&count).Error; err != nil {
		return err
	}
	report.ExpiredBatches = int(count)
	if !write || count == 0 {
		return nil
	}
	result := db.Where("expires_at < ?", cutoff).Delete(&importBatch{})
	if result.Error != nil {
		return result.Error
	}
	report.ExpiredBatchesRemoved = int(result.RowsAffected)
	return nil
}

// collectMediaReferences 收集「还算被用到」的媒体 ID：所有产品（draft 与 live 都算，
// 下架/草稿里的图也不能删）加未过期导入批次的草稿。
func collectMediaReferences(db *gorm.DB, now time.Time) (map[string]bool, error) {
	refs := map[string]bool{}
	var products []Product
	if err := db.Select("draft", "live").Find(&products).Error; err != nil {
		return nil, err
	}
	for _, product := range products {
		for _, id := range mediaIDsOf(product.Draft, product.Live) {
			refs[id] = true
		}
	}
	var batches []importBatch
	if err := db.Select("draft").Where("expires_at > ?", now).Find(&batches).Error; err != nil {
		return nil, err
	}
	for _, batch := range batches {
		for _, product := range batch.Draft {
			for _, id := range mediaIDsOf(product.Draft) {
				refs[id] = true
			}
		}
	}
	return refs, nil
}

func (s *Service) cleanupOrphanMedia(ctx context.Context, now time.Time, write bool, report *CleanupReport) error {
	db := s.db.WithContext(ctx)
	var legacy int64
	if err := db.Model(&Media{}).Where("storage_url = '' AND created_at < ?", now.Add(-MediaOrphanTTL)).Count(&legacy).Error; err != nil {
		return err
	}
	report.SkippedLegacy = int(legacy)

	refs, err := collectMediaReferences(db, now)
	if err != nil {
		return err
	}
	var rows []Media
	if err := db.Select("id", "storage_url", "byte_size").
		Where("storage_url <> '' AND created_at < ?", now.Add(-MediaOrphanTTL)).
		Order("created_at, id").Find(&rows).Error; err != nil {
		return err
	}
	candidates := make([]Media, 0, len(rows))
	for _, row := range rows {
		if refs[row.ID] {
			continue
		}
		candidates = append(candidates, row)
		report.OrphanMediaBytes += row.ByteSize
	}
	report.OrphanMedia = len(candidates)
	if !write {
		return nil
	}
	if s.files == nil {
		return ErrMediaStorageUnconfigured
	}
	for _, candidate := range candidates {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		removed := false
		err := db.Transaction(func(tx *gorm.DB) error {
			var row Media
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Select("id", "storage_url").First(&row, "id = ?", candidate.ID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil
				}
				return err
			}
			// 持锁后重查引用：保存/确认导入的写事务会对媒体行加共享锁，二者互斥。
			fresh, err := collectMediaReferences(tx, now)
			if err != nil {
				return err
			}
			if fresh[row.ID] || row.StorageURL == "" {
				return nil
			}
			if err := s.files.DeleteWithContext(ctx, row.StorageURL); err != nil {
				return err
			}
			if err := tx.Delete(&Media{}, "id = ?", row.ID).Error; err != nil {
				return err
			}
			removed = true
			return nil
		})
		if err != nil {
			report.DeleteFailures++
			continue
		}
		if removed {
			report.OrphanMediaRowsRemoved++
			report.OrphanObjectsRemoved++
		}
	}
	return nil
}

// collectStorageURLKeys 全量引用集：所有 media 行的 storage_url → 对象 key。
// 提取不出 key 的非空 URL 视为异常整体报错——「不知道谁在引用」不能当成「没人引用」。
func (s *Service) collectStorageURLKeys() (map[string]bool, error) {
	var urls []string
	if err := s.db.Model(&Media{}).Where("storage_url <> ''").Pluck("storage_url", &urls).Error; err != nil {
		return nil, err
	}
	refs := make(map[string]bool, len(urls))
	for _, u := range urls {
		key := filestore.AttachmentKey(u, filestore.PortalProductImageDirPrefix)
		if key == "" {
			return nil, errors.New("媒体行 storage_url 提取不出对象 key")
		}
		refs[key] = true
	}
	return refs, nil
}

func (s *Service) cleanupOrphanObjects(ctx context.Context, now time.Time, write bool, report *CleanupReport) error {
	if s.files == nil {
		return ErrMediaStorageUnconfigured
	}
	count := filestore.RunOrphanSweep(ctx, filestore.OrphanSweepConfig{
		Domain: "portal_product_image",
		TTL:    MediaOrphanTTL,
		DryRun: !write,
		List: func(c context.Context) ([]storage.FileInfo, error) {
			return s.files.ListWithInfoWithContext(c, filestore.PortalProductImageDirPrefix)
		},
		Referenced: s.collectStorageURLKeys,
		KeyOf:      func(u string) string { return filestore.AttachmentKey(u, filestore.PortalProductImageDirPrefix) },
		DeleteFile: s.files.DeleteWithContext,
	})
	report.PrefixObjectsRemoved = count
	return nil
}
