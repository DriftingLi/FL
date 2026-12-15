package portalproduct

import (
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (job translationJob) input(draft Fields) map[string]string {
	input := translationInput(draft)
	if len(job.Targets) > 0 {
		for key := range input {
			if !job.Targets[key] {
				delete(input, key)
			}
		}
	}
	return input
}

func saveTranslatedDraft(tx *gorm.DB, code string, version int, draft Fields, product *Product) error {
	lock := clause.Locking{Strength: "UPDATE"}
	// 锁顺序固定为「产品行 → 译文行」，与 finishTranslation、DeleteProduct 同序，避免互等。
	result := tx.Clauses(lock).Where("code = ? AND version = ?", code, version).Limit(1).Find(product)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrConflict
	}
	var job translationJob
	if err := tx.Clauses(lock).Where("code = ?", code).Limit(1).Find(&job).Error; err != nil {
		return err
	}
	changed := job.prepareEdit(product.Draft, &draft)
	update := tx.Model(product).Where("version = ?", version).Updates(map[string]any{"draft": fieldsJSON(draft), "version": gorm.Expr("version + 1")})
	if update.Error != nil {
		return update.Error
	}
	if update.RowsAffected != 1 {
		return ErrConflict
	}
	if changed {
		job.Code = code
		if err := tx.Save(&job).Error; err != nil {
			return err
		}
	}
	return tx.First(product, "code = ?", code).Error
}

func (job *translationJob) prepareEdit(previous Fields, draft *Fields) bool {
	before := translationFields(&previous)
	targets := make(map[string]bool)
	changed := false
	for i, field := range translationFields(draft) {
		old := before[i]
		if *old.target != *field.target && job.Generated[field.key] {
			delete(job.Generated, field.key)
			changed = true
		}
		if old.source == field.source {
			continue
		}
		if job.Generated[field.key] {
			*field.target = ""
			delete(job.Generated, field.key)
			changed = true
		}
		if field.source != "" && *field.target == "" {
			targets[field.key] = true
		}
	}
	if len(targets) == 0 {
		return changed
	}
	if job.Status == translationQueued || job.Status == translationRunning {
		for key := range job.input(*draft) {
			targets[key] = true
		}
	}
	job.Targets = targets
	job.TranslationStatus = TranslationStatus{Status: translationQueued}
	job.Attempts, job.Lease, job.ReadyAt = 0, "", time.Now()
	return true
}
