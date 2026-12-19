package portalproduct

import (
	"context"
	"slices"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type TranslationConfirmation struct {
	Code    string   `json:"code"`
	Version int      `json:"version"`
	Fields  []string `json:"fields"`
}

// confirmTranslations 记录「人工已核对，现有译文可接受」，不改写译文、不重译。
func (s *Service) confirmTranslations(ctx context.Context, items []TranslationConfirmation) error {
	if len(items) == 0 || len(items) > 100 {
		return InputError("请选择 1–100 款产品")
	}
	slices.SortFunc(items, func(a, b TranslationConfirmation) int { return strings.Compare(a.Code, b.Code) })
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for i, item := range items {
			if i > 0 && items[i-1].Code == item.Code {
				return InputError("产品编号重复")
			}
			if err := confirmTranslation(tx, item); err != nil {
				return err
			}
		}
		return nil
	})
}

func confirmTranslation(tx *gorm.DB, item TranslationConfirmation) error {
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
	issues := map[string]TranslationIssue{}
	for _, issue := range translationIssues(p.Draft, job.Generated, job.Accepted) {
		issues[issue.Key] = issue
	}
	confirmed := map[string]bool{}
	for _, key := range item.Fields {
		if confirmed[key] {
			return InputError("确认字段重复")
		}
		issue, ok := issues[key]
		if !ok {
			return InputError("只能确认当前存在校验异常的字段")
		}
		if issue.Value == "" {
			return InputError("空译文须先补译，不能确认")
		}
		if !confirmableReason(issue.Reason) {
			return InputError("该字段仍是硬性译文错误，请修改或重新翻译")
		}
		job.acceptField(issue.Key, issue.Source, issue.Value)
		confirmed[key] = true
	}
	if len(confirmed) == 0 {
		return InputError("请选择要确认的异常字段")
	}
	job.Code = p.Code
	if len(translationIssues(p.Draft, job.Generated, job.Accepted)) == 0 {
		job.TranslationStatus = TranslationStatus{Status: translationDone}
	}
	if err := tx.Save(&job).Error; err != nil {
		return err
	}
	return tx.Model(&p).Update("version", gorm.Expr("version + 1")).Error
}
