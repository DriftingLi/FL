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
	if status == translationRunning || status == translationQueued {
		return q.Where("code IN (?)", sub.Where("status = ?", status))
	}
	// Use the same current-draft checks for counts, filters and editor status.
	var matches []string
	var jobs []translationJob
	db := q.Session(&gorm.Session{NewDB: true})
	err := db.Where("status NOT IN ?", []string{translationQueued, translationRunning}).FindInBatches(&jobs, 100, func(tx *gorm.DB, _ int) error {
		byCode := map[string]translationJob{}
		codes := make([]string, 0, len(jobs))
		for _, job := range jobs {
			codes = append(codes, job.Code)
			byCode[job.Code] = job
		}
		var products []Product
		if err := tx.Select("code", "draft").Where("code IN ?", codes).Find(&products).Error; err != nil {
			return err
		}
		for _, p := range products {
			job := byCode[p.Code]
			state := job.effectiveStatus(translationIssues(p.Draft, job.Generated, job.Accepted)).Status
			if state == status || status == "issues" && state != translationDone {
				matches = append(matches, p.Code)
			}
		}
		return nil
	}).Error
	if err != nil {
		_ = q.AddError(err)
	}
	return q.Where("code IN ?", matches)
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
				delete(job.Accepted, field.key)
				job.Targets = map[string]bool{replacementKey(field.key): true}
				job.TranslationStatus = TranslationStatus{Status: translationQueued}
				job.Attempts, job.Lease, job.ReadyAt = 0, "", time.Now()
			} else {
				if *field.target == "" {
					return InputError("译文不能为空")
				}
				for _, issue := range translationIssues(p.Draft, job.Generated, job.Accepted) {
					if issue.Key == field.key && !confirmableReason(issue.Reason) {
						return InputError("该字段仍是硬性译文错误，请修改或重新翻译")
					}
				}
				delete(job.Generated, "review:"+field.key)
				delete(job.Generated, "stale:"+field.key)
				delete(job.Generated, field.key)
				job.accept(field)
				if len(translationIssues(p.Draft, job.Generated, job.Accepted)) == 0 {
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
