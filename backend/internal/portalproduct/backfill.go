package portalproduct

import (
	"context"
	"fmt"

	"gorm.io/gorm"

	"forklift-training/internal/filestore"
)

// BackfillItem 回填清单的一行：Outcome 取值 stored / skipped / failed。
type BackfillItem struct {
	ID      string `json:"id"`
	Outcome string `json:"outcome"`
	Reason  string `json:"reason,omitempty"`
	OldSize int    `json:"old_size"`
	NewSize int    `json:"new_size"`
}

// BackfillReport 一轮回填的合计。
// 不对接 HTTP 响应（只给运维命令打印），故不带 json tag。
type BackfillReport struct {
	DryRun  bool
	Total   int
	Stored  int
	Skipped int
	Failed  int
	OldSize int64
	NewSize int64
	Items   []BackfillItem
}

// BackfillOptions 回填参数。Write=false 为 dry-run：只清点，不调 sidecar、不写对象、不改库。
type BackfillOptions struct {
	Write  bool
	Batch  int
	OnItem func(BackfillItem)
}

// BackfillMedia 把 portal_product_media 里仍是 bytea 的遗留行搬到对象存储（经 sidecar 转 WebP），
// 只更新 storage_url/byte_size/type，**不清空 content**（双读窗口与回滚兜底，drop 列走独立迁移）。
//
// 幂等与可续跑：只选 storage_url=” 的行；中途被打断重跑只处理剩下的；
// 对象已传但 DB 未改的行重跑会再传一份对象，旧对象由前缀差集回收在 24h 后清掉。
// 单行失败只记进清单、整批继续。
func (s *Service) BackfillMedia(ctx context.Context, opts BackfillOptions) (BackfillReport, error) {
	report := BackfillReport{DryRun: !opts.Write}
	if s.files == nil {
		return report, ErrMediaStorageUnconfigured
	}
	batch := opts.Batch
	if batch <= 0 {
		batch = 50
	}
	db := s.db.WithContext(ctx)
	var pending int64
	if err := db.Model(&Media{}).Where("storage_url = '' AND content IS NOT NULL").Count(&pending).Error; err != nil {
		return report, err
	}
	report.Total = int(pending)
	if !opts.Write {
		var sizes struct{ Total int64 }
		if err := db.Model(&Media{}).Select("COALESCE(SUM(length(content)), 0) AS total").
			Where("storage_url = '' AND content IS NOT NULL").Scan(&sizes).Error; err != nil {
			return report, err
		}
		report.OldSize = sizes.Total
		return report, nil
	}
	var lastID string
	for {
		if err := ctx.Err(); err != nil {
			return report, err
		}
		var rows []Media
		query := db.Select("id", "type", "content").Where("storage_url = '' AND content IS NOT NULL")
		if lastID != "" {
			query = query.Where("id > ?", lastID)
		}
		if err := query.Order("id").Limit(batch).Find(&rows).Error; err != nil {
			return report, err
		}
		if len(rows) == 0 {
			return report, nil
		}
		for i := range rows {
			row := rows[i]
			item := backfillOne(ctx, db, s.files, row)
			report.Items = append(report.Items, item)
			if opts.OnItem != nil {
				opts.OnItem(item)
			}
			switch item.Outcome {
			case "stored":
				report.Stored++
				report.OldSize += int64(item.OldSize)
				report.NewSize += int64(item.NewSize)
			case "skipped":
				report.Skipped++
			case "failed":
				report.Failed++
			}
			lastID = row.ID
		}
	}
}

func backfillOne(ctx context.Context, db *gorm.DB, files MediaFiles, row Media) BackfillItem {
	item := BackfillItem{ID: row.ID, OldSize: len(row.Content)}
	if len(row.Content) == 0 {
		item.Outcome = "failed"
		item.Reason = "content 为空"
		return item
	}
	var exists int64
	if err := db.Model(&Media{}).Where("id = ? AND storage_url <> ''", row.ID).Count(&exists).Error; err != nil {
		item.Outcome = "failed"
		item.Reason = err.Error()
		return item
	}
	if exists > 0 {
		item.Outcome = "skipped"
		return item
	}
	media := Media{ID: row.ID, Type: row.Type, Content: row.Content}
	saved, err := files.SaveImage(media.Content, mediaFilename(row.ID, row.Type), filestore.PortalProductImageDirPrefix)
	if err != nil {
		item.Outcome = "failed"
		item.Reason = err.Error()
		return item
	}
	result := db.Model(&Media{}).Where("id = ? AND storage_url = ''", row.ID).Updates(map[string]any{
		"storage_url": saved.URL,
		"byte_size":   saved.Size,
		"type":        saved.ContentType,
	})
	if result.Error != nil {
		item.Outcome = "failed"
		item.Reason = result.Error.Error()
		return item
	}
	if result.RowsAffected != 1 {
		item.Outcome = "skipped"
		return item
	}
	item.Outcome = "stored"
	item.NewSize = saved.Size
	return item
}

// BackfillSummary 给命令行打印的一行合计（避免让命令依赖内部字段）。
func (r BackfillReport) Summary() string {
	return fmt.Sprintf("合计 %d 行；已回填 %d，跳过 %d，失败 %d；源 %d 字节 → 目标 %d 字节",
		r.Total, r.Stored, r.Skipped, r.Failed, r.OldSize, r.NewSize)
}
