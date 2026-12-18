package portalproduct

import (
	"context"
	"database/sql"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type TranslationIssue struct {
	Key    string `json:"key"`
	Source string `json:"source"`
	Value  string `json:"value"`
	Reason string `json:"reason"`
	Manual bool   `json:"manual"`
}

type TranslationAuditRow struct {
	Code       string             `json:"code"`
	Name       string             `json:"name"`
	Version    int                `json:"version"`
	Status     TranslationStatus  `json:"status"`
	Issues     []TranslationIssue `json:"issues" nullability:"nonnil"`
	LiveIssues []TranslationIssue `json:"live_issues" nullability:"nonnil"`
	Product    *AdminProduct      `json:"product,omitempty" extensions:"x-optional"`
}

type TranslationAudit struct {
	Scanned int                   `json:"scanned"`
	Rows    []TranslationAuditRow `json:"rows" nullability:"nonnil"`
}

type TranslationRepair struct {
	Code    string   `json:"code"`
	Version int      `json:"version"`
	Fields  []string `json:"fields"`
	Replace []string `json:"replace"`
}

func translationIssues(draft Fields, generated map[string]bool, accepted map[string]string) []TranslationIssue {
	result := make([]TranslationIssue, 0)
	for _, field := range translationFields(&draft) {
		source, value := strings.TrimSpace(field.source), strings.TrimSpace(*field.target)
		if source == "" || acceptedField(accepted, field.key, source, value) {
			continue
		}
		reason := checkTranslation(field.key, source, value, field.limit)
		if reason == "" && duplicateModel(draft, field.key, value) {
			reason = "duplicate"
		}
		if reason == "" && richMismatch(draft, field.key) {
			reason = "format"
		}
		if reason == "" && (generated["review:"+field.key] || generated["stale:"+field.key]) {
			reason = "review"
		}
		if reason == "" {
			continue
		}
		result = append(result, TranslationIssue{Key: field.key, Source: source, Value: value, Reason: reason, Manual: value != "" && !generated[field.key]})
	}
	return result
}

func (s *Service) translationAudit(ctx context.Context, codes []string) (TranslationAudit, error) {
	result := TranslationAudit{Rows: make([]TranslationAuditRow, 0)}
	if len(codes) > 100 {
		return result, InputError("每次最多查询 100 款产品")
	}
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var jobs []translationJob
		query := tx
		if len(codes) > 0 {
			query = tx.Where("code IN ?", codes).Session(&gorm.Session{})
		}
		if err := query.Select("code", "status", "reason", "generated", "targets", "accepted").Find(&jobs).Error; err != nil {
			return err
		}
		byCode := make(map[string]translationJob, len(jobs))
		for _, job := range jobs {
			byCode[job.Code] = job
		}
		var products []Product
		return query.FindInBatches(&products, 100, func(_ *gorm.DB, _ int) error {
			for _, p := range products {
				result.Scanned++
				job := byCode[p.Code]
				row := TranslationAuditRow{Code: p.Code, Name: p.Draft.NameZH, Version: p.Version, Status: job.publicStatus(),
					Issues: translationIssues(p.Draft, job.Generated, job.Accepted), LiveIssues: []TranslationIssue{}}
				if job.Code != "" {
					row.Status = job.effectiveStatus(row.Issues)
				}
				if p.Published {
					row.LiveIssues = translationIssues(p.Live, nil, job.Accepted)
				}
				if len(codes) > 0 {
					row.Product = &AdminProduct{Product: p, State: productState(p)}
				} else if len(row.Issues) == 0 && len(row.LiveIssues) == 0 {
					continue
				}
				result.Rows = append(result.Rows, row)
			}
			return nil
		}).Error
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return result, err
}

func (s *Service) repairTranslations(ctx context.Context, items []TranslationRepair) error {
	if len(items) == 0 || len(items) > 100 {
		return InputError("请选择 1–100 款产品")
	}
	slices.SortFunc(items, func(a, b TranslationRepair) int { return strings.Compare(a.Code, b.Code) })
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for i, item := range items {
			if i > 0 && items[i-1].Code == item.Code {
				return InputError("产品编号重复")
			}
			if err := queueRepair(tx, item); err != nil {
				return err
			}
		}
		return nil
	})
}

func queueRepair(tx *gorm.DB, item TranslationRepair) error {
	lock := clause.Locking{Strength: "UPDATE"}
	var p Product
	found := tx.Clauses(lock).Where("code = ? AND version = ?", item.Code, item.Version).Limit(1).Find(&p)
	if found.Error != nil {
		return found.Error
	}
	if found.RowsAffected != 1 {
		return ErrConflict
	}
	var job translationJob
	if err := tx.Clauses(lock).Where("code = ?", item.Code).Limit(1).Find(&job).Error; err != nil {
		return err
	}
	if job.Status == translationQueued || job.Status == translationRunning {
		return ErrConflict
	}
	issues := translationIssues(p.Draft, job.Generated, job.Accepted)
	targets := map[string]bool{}
	for _, issue := range issues {
		if issue.Manual {
			if slices.Contains(item.Replace, issue.Key) {
				targets[replacementKey(issue.Key)] = true
			}
		} else if slices.Contains(item.Fields, issue.Key) {
			targets[issue.Key] = true
			if issue.Value != "" {
				if job.Generated == nil {
					job.Generated = map[string]bool{}
				}
				job.Generated["stale:"+issue.Key] = true
			}
		}
	}
	if len(targets) == 0 || len(targets) != len(item.Fields)+len(item.Replace) {
		return InputError("请选择异常字段，人工或来源不明的译文须单独确认")
	}
	job.Code, job.Targets = p.Code, targets
	job.TranslationStatus = TranslationStatus{Status: translationQueued}
	job.Attempts, job.Lease, job.ReadyAt = 0, "", time.Now()
	return tx.Save(&job).Error
}

// 替换授权随本次任务存在，不能将尚未替换的人工译文标为机器生成。
func replacementKey(key string) string { return "replace:" + key }
