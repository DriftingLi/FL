package portalproduct

import (
	"forklift-training/pkg/response"
	"github.com/gin-gonic/gin"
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
	stats, err := h.service.productStats(c.Request.Context())
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, stats)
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
	err := h.service.reviewTranslation(c.Request.Context(), c.Param("code"), req)
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, nil)
}
