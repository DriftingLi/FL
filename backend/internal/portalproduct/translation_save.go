package portalproduct

import (
	"reflect"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (job translationJob) input(draft Fields) map[string]string {
	input := job.missing(draft)
	if len(job.Targets) > 0 {
		for key := range input {
			if !job.Targets[key] && !job.Targets[replacementKey(key)] {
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
	draft.retainRich(product.Draft)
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
		if strings.HasPrefix(field.key, "description_") {
			if job.Generated == nil {
				job.Generated = map[string]bool{}
			}
			oldDoc := *previous.rich(field.key)
			nextDoc := *draft.rich(field.key)
			manual := *old.target != *field.target || !reflect.DeepEqual(oldDoc, nextDoc) && (oldDoc != nil || !reflect.DeepEqual(nextDoc, paragraphs(*old.target)))
			sourceEdit := old.source != field.source || !reflect.DeepEqual(previous.Rich, draft.Rich) && (previous.Rich != nil || !reflect.DeepEqual(draft.Rich, paragraphs(old.source)))
			if job.Targets[replacementKey(field.key)] && (manual || sourceEdit) {
				delete(job.Targets, replacementKey(field.key))
				changed = true
			}
			if manual {
				delete(job.Generated, field.key)
				delete(job.Generated, "stale:"+field.key)
				delete(job.Generated, "review:"+field.key)
				delete(job.Targets, replacementKey(field.key))
				changed = true
			}
			if sourceEdit && *field.target != "" {
				if !job.Generated[field.key] {
					job.Generated["review:"+field.key] = true
					changed = true
					continue
				}
				if field.source != "" {
					beforeDoc := previous.Rich
					if beforeDoc == nil {
						beforeDoc = paragraphs(old.source)
					}
					if nextDoc == nil {
						nextDoc = paragraphs(*field.target)
					}
					if sync := reformat(beforeDoc, draft.Rich, nextDoc); sync != nil {
						*draft.rich(field.key) = sync
						continue
					}
					if previous.Rich != nil || draft.Rich != nil {
						job.Generated["stale:"+field.key] = true
						targets[field.key] = true
						changed = true
						continue
					}
				} else {
					*draft.rich(field.key) = nil
				}
			}
		}
		if job.Targets[replacementKey(field.key)] && (*old.target != *field.target || old.source != field.source) {
			job.Targets[replacementKey(field.key)] = false
			changed = true
		}
		if *old.target != *field.target && job.Generated[field.key] {
			delete(job.Generated, field.key)
			changed = true
		}
		if old.source == field.source {
			if field.source != "" && *old.target != "" && *field.target == "" {
				targets[field.key] = true
			}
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
	missing := job.missing(*draft)
	if len(missing) == 0 && job.Status != "" {
		job.TranslationStatus = TranslationStatus{Status: translationDone}
		job.Lease, job.Targets = "", nil
		return true
	}
	if len(targets) == 0 {
		if job.Status == translationDone {
			job.TranslationStatus = TranslationStatus{Status: translationReview}
			return true
		}
		return changed
	}
	if job.Status != "" {
		for key := range missing {
			if job.Targets[replacementKey(key)] && (job.Status == translationQueued || job.Status == translationRunning) {
				targets[replacementKey(key)] = true
			} else {
				targets[key] = true
			}
		}
	}
	job.Targets = targets
	job.TranslationStatus = TranslationStatus{Status: translationQueued}
	job.Attempts, job.Lease, job.ReadyAt = 0, "", time.Now()
	return true
}
