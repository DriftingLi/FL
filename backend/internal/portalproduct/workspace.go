package portalproduct

import (
	"time"

	"forklift-training/pkg/response"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type ProductWorkspace struct {
	Product   AdminProduct       `json:"product"`
	Status    TranslationStatus  `json:"status"`
	Generated map[string]bool    `json:"generated"`
	Issues    []TranslationIssue `json:"issues"`
}
type TranslationDecision struct {
	Version   int    `json:"version"`
	Field     string `json:"field"`
	Translate bool   `json:"translate"`
}

// @Summary 获取编辑或审核中的产品
// @Security BearerAuth
// @Param code path string true "产品编号"
// @Success 200 {object} response.R{data=portalproduct.ProductWorkspace}
// @Router /admin/portal-products/{code} [get]
func (h handler) workspace(c *gin.Context) {
	page, err := h.service.adminSnapshot(c.Request.Context(), AdminListQuery{Code: c.Param("code")})
	if err != nil {
		h.fail(c, err)
		return
	}
	if len(page.Products) == 0 {
		h.fail(c, ErrNotFound)
		return
	}
	p := page.Products[0]
	if p.Generated == nil {
		p.Generated = map[string]bool{}
	}
	response.Success(c, ProductWorkspace{p, page.Translations[p.Code], p.Generated, p.Issues})
}

type ProductStats struct {
	Counts map[string]int64 `json:"counts"`
}

// @Summary 统计产品状态
// @Security BearerAuth
// @Success 200 {object} response.R{data=portalproduct.ProductStats}
// @Router /admin/portal-products/stats [get]
func (h handler) stats(c *gin.Context) {
	var rows []struct {
		State string
		Total int64
	}
	db := h.service.db.WithContext(c.Request.Context())
	if err := db.Model(&Product{}).Select(adminStateCases + " AS state, count(*) AS total").Group(adminStateCases).Scan(&rows).Error; err != nil {
		h.fail(c, err)
		return
	}
	counts := map[string]int64{}
	for _, r := range rows {
		counts[r.State] = r.Total
		counts["all"] += r.Total
	}
	var count int64
	if err := translationFilter(db.Model(&Product{}), "issues").Count(&count).Error; err != nil {
		h.fail(c, err)
		return
	}
	counts["issues"] = count
	response.Success(c, ProductStats{counts})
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

// @Summary 核对或重译指定字段
// @Security BearerAuth
// @Param code path string true "产品编号"
// @Param request body portalproduct.TranslationDecision true "核对决定"
// @Success 200 {object} response.R
// @Router /admin/portal-products/{code}/translation/review [post]
func (h handler) decision(c *gin.Context) {
	var req TranslationDecision
	if !bindJSON(c, &req) {
		return
	}
	err := h.service.db.WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		lock := clause.Locking{Strength: "UPDATE"}
		var p Product
		r := tx.Clauses(lock).Where("code = ? AND version = ?", c.Param("code"), req.Version).Limit(1).Find(&p)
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
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, nil)
}
