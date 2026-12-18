package portalproduct

import (
	"strings"

	"github.com/gin-gonic/gin"

	"forklift-training/pkg/response"
)

// @Summary 检测官网产品译文或查询所选产品的修复进度
// @Security BearerAuth
// @Param codes query string false "逗号分隔的产品编号，指定时返回对应产品快照"
// @Success 200 {object} response.R{data=portalproduct.TranslationAudit}
// @Router /admin/portal-products/translation-audit [get]
func (h handler) translationAudit(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	var codes []string
	if raw := c.Query("codes"); raw != "" {
		codes = strings.Split(raw, ",")
	}
	result, err := h.service.translationAudit(c.Request.Context(), codes)
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, result)
}

type RepairRequest struct {
	Products []TranslationRepair `json:"products"`
}

// @Summary 批量修复所选官网产品草稿译文
// @Security BearerAuth
// @Param request body portalproduct.RepairRequest true "修复字段及明确授权替换的字段"
// @Success 200 {object} response.R
// @Router /admin/portal-products/translation-repairs [post]
func (h handler) repairTranslations(c *gin.Context) {
	var request RepairRequest
	if !bindJSON(c, &request) {
		return
	}
	if err := h.service.repairTranslations(c.Request.Context(), request.Products); err != nil {
		h.fail(c, err)
		return
	}
	codes := make([]string, 0, len(request.Products))
	for _, item := range request.Products {
		codes = append(codes, item.Code)
	}
	c.Set("audit_subjects", codes)
	response.Success(c, nil)
}

type TranslationConfirmRequest struct {
	Products []TranslationConfirmation `json:"products"`
}

// @Summary 批量确认官网产品现有译文
// @Security BearerAuth
// @Param request body portalproduct.TranslationConfirmRequest true "确认字段"
// @Success 200 {object} response.R
// @Router /admin/portal-products/translation-confirmations [post]
func (h handler) confirmTranslations(c *gin.Context) {
	var request TranslationConfirmRequest
	if !bindJSON(c, &request) {
		return
	}
	if err := h.service.confirmTranslations(c.Request.Context(), request.Products); err != nil {
		h.fail(c, err)
		return
	}
	codes := make([]string, 0, len(request.Products))
	for _, item := range request.Products {
		codes = append(codes, item.Code)
	}
	c.Set("audit_subjects", codes)
	response.Success(c, nil)
}
