package portalproduct

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/google/uuid"
	"go.uber.org/zap"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	translationQueued   = "queued"
	translationRunning  = "running"
	translationDone     = "done"
	translationFailed   = "failed"
	translationReview   = "review"
	translationAttempts = 3
	translationTimeout  = 45 * time.Second
)

type TranslationStatus struct {
	Status   string            `json:"status"`
	Reason   string            `json:"reason"`
	Problems map[string]string `json:"problems,omitempty" gorm:"-" extensions:"x-optional"`
}

type translationJob struct {
	Code string `gorm:"primaryKey"`
	TranslationStatus
	Attempts  int
	ReadyAt   time.Time
	Lease     string
	Generated map[string]bool   `gorm:"serializer:json;type:jsonb"`
	Targets   map[string]bool   `gorm:"serializer:json;type:jsonb"`
	Accepted  map[string]string `gorm:"serializer:json;type:jsonb"`
}

func (translationJob) TableName() string { return "portal_product_translations" }

func enqueueTranslations(tx *gorm.DB, drafts []Product, codes []string, now time.Time) error {
	var jobs []translationJob
	for i, product := range drafts {
		if len(translationInput(product.Draft)) != 0 {
			jobs = append(jobs, translationJob{
				Code: codes[i], TranslationStatus: TranslationStatus{Status: translationQueued}, ReadyAt: now,
			})
		}
	}
	if len(jobs) == 0 {
		return nil
	}
	return tx.Create(&jobs).Error
}

func (s *Service) translationStatuses(ctx context.Context) (map[string]TranslationStatus, error) {
	var jobs []translationJob
	if err := s.db.WithContext(ctx).Select("code", "status", "reason").Find(&jobs).Error; err != nil {
		return nil, err
	}
	statuses := make(map[string]TranslationStatus, len(jobs))
	for _, job := range jobs {
		statuses[job.Code] = job.publicStatus()
	}
	return statuses, nil
}

// translationStatusesOf 当前页的译文状态 + 「是否还有任务在跑」。
//
// 为什么要按页收窄：列表页分页后一次只有一页的行，译文状态表却是全量的——不收窄的话
// 每次翻页都要把整张任务表搬过来，分页省下的那一半流量又还回去了。
// pending 单独回答「还有没有 queued/running」：轮询要靠它决定继不继续，
// 而它不能由「这一页有没有 running」推出来（在跑的任务可能落在别的页上）。
func (s *Service) translationStatusesOf(ctx context.Context, products []AdminProduct) (map[string]TranslationStatus, bool, error) {
	codes := codesOf(products)
	statuses := make(map[string]TranslationStatus, len(codes))
	if len(codes) > 0 {
		var jobs []translationJob
		err := s.db.WithContext(ctx).Select("code", "status", "reason", "generated", "targets", "accepted").
			Where("code IN ?", codes).Find(&jobs).Error
		if err != nil {
			return nil, false, err
		}
		index := map[string]int{}
		for i, p := range products {
			index[p.Code] = i
			products[i].Issues = translationIssues(p.Draft, nil, nil)
		}
		for _, job := range jobs {
			p := &products[index[job.Code]]
			p.Generated = job.Generated
			p.Issues = translationIssues(p.Draft, job.Generated, job.Accepted)
			statuses[job.Code] = job.effectiveStatus(p.Issues)
		}
	}
	var running int64
	err := s.db.WithContext(ctx).Model(&translationJob{}).
		Where("status IN ?", []string{translationQueued, translationRunning}).
		Count(&running).Error
	if err != nil {
		return nil, false, err
	}
	return statuses, running > 0, nil
}

func (s *Service) queueTranslation(ctx context.Context, code string) error {
	// 事务内先锁产品行再写译文行，与删除产品同锁序（删除会随产品一并清掉译文任务）。
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var product Product
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("code", "draft").First(&product, "code = ?", code).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		var previous translationJob
		if err := tx.Where("code = ?", code).Limit(1).Find(&previous).Error; err != nil {
			return err
		}
		if len(previous.missing(product.Draft)) == 0 {
			return InputError("没有需要补翻译的名称、型号或简介")
		}
		job := translationJob{
			Code: product.Code, TranslationStatus: TranslationStatus{Status: translationQueued}, ReadyAt: time.Now(),
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "code"}},
			DoUpdates: clause.AssignmentColumns([]string{"status", "reason", "attempts", "ready_at", "lease", "targets"}),
			Where: clause.Where{Exprs: []clause.Expression{clause.IN{
				Column: clause.Column{Table: clause.CurrentTable, Name: "status"},
				Values: []any{translationDone, translationReview, translationFailed},
			}}},
		}).Create(&job).Error
	})
}

func (s *Service) retryTranslation(ctx context.Context, code string) error {
	db := s.db.WithContext(ctx)
	update := db.Model(&translationJob{}).Where("code = ? AND status = ?", code, translationFailed).
		Updates(map[string]any{"status": translationQueued, "reason": "", "attempts": 0, "ready_at": time.Now(), "lease": "", "targets": nil})
	if update.Error != nil || update.RowsAffected == 1 {
		return update.Error
	}
	var job translationJob
	err := db.First(&job, "code = ?", code).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if job.Status == translationQueued || job.Status == translationRunning {
		return nil
	}
	return ErrConflict
}

func (s *Service) claimTranslation(ctx context.Context, now time.Time) (translationJob, error) {
	var job translationJob
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		found := tx.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
			Where("status IN ? AND ready_at <= ?", []string{translationQueued, translationRunning}, now).
			Order("ready_at, code").Limit(1).Find(&job)
		if found.Error != nil || found.RowsAffected == 0 {
			return found.Error
		}
		if job.Attempts >= translationAttempts {
			job.Status, job.Reason, job.Lease = translationFailed, "retryable", ""
		} else {
			job.Status, job.Reason, job.Lease = translationRunning, "", uuid.NewString()
			job.Attempts++
			job.ReadyAt = now.Add(3 * translationTimeout)
		}
		return tx.Save(&job).Error
	})
	return job, err
}

func (s *Service) RunTranslations(ctx context.Context, model translationModel, logger *zap.Logger) {
	var workers sync.WaitGroup
	for range 2 {
		workers.Go(func() {
			if err := s.runTranslation(ctx, model); err != nil && ctx.Err() == nil {
				logger.Warn("官网产品翻译任务处理失败", zap.Error(err))
			}
		})
	}
	workers.Wait()
}

func (s *Service) runTranslation(ctx context.Context, model translationModel) error {
	job, err := s.claimTranslation(ctx, time.Now())
	if err != nil || job.Lease == "" {
		return err
	}
	var product Product
	if err := s.db.WithContext(ctx).First(&product, "code = ?", job.Code).Error; err != nil {
		return err
	}
	input := job.input(product.Draft)
	var output map[string]string
	var modelErr error
	if len(input) > 0 {
		problems := map[string]string{}
		output, modelErr = translateFields(ctx, model, input, product.Draft, job.publicStatus().Problems, problems)
		job.Problems = problems
	}
	return s.finishTranslation(ctx, job, input, output, modelErr)
}

func (s *Service) finishTranslation(ctx context.Context, job translationJob, input, output map[string]string, modelErr error) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// 锁顺序固定为「产品行 → 译文行」：删除产品（DeleteProduct）也先锁产品行再删译文行，
		// 两条路径不互等。产品已不存在（翻译途中被删）直接收工——译文任务已随产品删除。
		var product Product
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&product, "code = ?", job.Code).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		var current translationJob
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Take(&current, "code = ? AND lease = ? AND status = ?", job.Code, job.Lease, translationRunning).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		current.Lease = ""
		// 删除已兑现的替换授权时保留字段范围，避免将其他缺译字段卷入本批。
		for key := range input {
			if current.Targets[replacementKey(key)] {
				current.Targets[key] = true
			}
		}
		if current.mergeTranslations(&product.Draft, input, output) {
			if err := tx.Model(&product).Updates(map[string]any{
				"draft": fieldsJSON(product.Draft), "version": gorm.Expr("version + 1"),
			}).Error; err != nil {
				return err
			}
		}
		// 剩余待处理输入必须在状态重置前算：missing 只在 queued/running 时承认 replace 授权，
		// 先改成 done 会把未修好的历史人工译文当成已收尾，既不重试也不报失败。
		pending := current.input(product.Draft)
		current.rememberProblems(pending, job.Problems)
		if len(pending) > 0 && modelErr == nil {
			modelErr = errInvalidTranslation
		}
		current.TranslationStatus = TranslationStatus{Status: translationDone}
		if modelErr != nil && len(pending) > 0 {
			current.Status = translationFailed
			current.Reason = translationFailure(modelErr)
			if (current.Reason == "retryable" || current.Reason == "invalid_output") && current.Attempts < translationAttempts {
				current.Status = translationQueued
				current.ReadyAt = time.Now().Add(time.Duration(current.Attempts) * 5 * time.Second)
			}
		} else if len(current.missing(product.Draft)) > 0 {
			current.Status = translationReview
		}
		return tx.Save(&current).Error
	})
}

func (job translationJob) effectiveStatus(issues []TranslationIssue) TranslationStatus {
	if job.Status == translationQueued || job.Status == translationRunning {
		return job.publicStatus()
	}
	if len(issues) == 0 {
		return TranslationStatus{Status: translationDone}
	}
	if job.Status != translationFailed {
		return TranslationStatus{Status: translationReview}
	}
	status := job.publicStatus()
	for _, issue := range issues {
		if status.Problems[issue.Key] == "" {
			status.Problems[issue.Key] = issue.Reason
		}
	}
	return status
}
