package portalproduct

import (
	"context"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *Service) productStats(ctx context.Context) (ProductStats, error) {
	var rows []struct {
		State string
		Total int64
	}
	db := s.db.WithContext(ctx)
	if err := db.Model(&Product{}).Select(adminStateCases + " AS state, count(*) AS total").Group(adminStateCases).Scan(&rows).Error; err != nil {
		return ProductStats{}, err
	}
	counts := map[string]int64{}
	for _, r := range rows {
		counts[r.State] = r.Total
		counts["all"] += r.Total
	}
	var count int64
	if err := translationFilter(db.Model(&Product{}), "issues").Count(&count).Error; err != nil {
		return ProductStats{}, err
	}
	counts["issues"] = count
	return ProductStats{counts}, nil
}

func translationFilter(q *gorm.DB, status string) *gorm.DB {
	if status == "" {
		return q
	}
	sub := q.Session(&gorm.Session{NewDB: true}).Model(&translationJob{}).Select("code")
	if status == "issues" {
		sub = sub.Where("status IN ? OR CAST(generated AS TEXT) LIKE ?", []string{translationFailed, translationReview}, "%review:%")
	} else {
		sub = sub.Where("status = ?", status)
	}
	return q.Where("code IN (?)", sub)
}

func (s *Service) reviewTranslation(ctx context.Context, code string, req TranslationDecision) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		lock := clause.Locking{Strength: "UPDATE"}
		var p Product
		r := tx.Clauses(lock).Where("code = ? AND version = ?", code, req.Version).Limit(1).Find(&p)
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected == 0 {
			return ErrConflict
		}
		var job translationJob
		if err := tx.Clauses(lock).Where("code = ?", p.Code).Limit(1).Find(&job).Error; err != nil {
			return err
		}
		if job.Status == translationRunning || job.Status == translationQueued {
			return ErrConflict
		}
		job.Code = p.Code
		for _, field := range translationFields(&p.Draft) {
			if field.key != req.Field || field.source == "" {
				continue
			}
			if req.Translate {
				job.Targets = map[string]bool{replacementKey(field.key): true}
				job.TranslationStatus = TranslationStatus{Status: translationQueued}
				job.Attempts, job.Lease, job.ReadyAt = 0, "", time.Now()
			} else {
				if *field.target == "" {
					return InputError("译文不能为空")
				}
				delete(job.Generated, "review:"+field.key)
				delete(job.Generated, "stale:"+field.key)
				delete(job.Generated, field.key)
				if len(translationIssues(p.Draft, job.Generated)) == 0 {
					job.TranslationStatus = TranslationStatus{Status: translationDone}
				}
			}
			if err := tx.Save(&job).Error; err != nil {
				return err
			}
			return tx.Model(&p).Update("version", gorm.Expr("version + 1")).Error
		}
		return InputError("请选择有中文原文的翻译字段")
	})
}
