// 本文件：招聘域 HTTP 出口之一 —— 企业招聘者工作区（第四角色 recruiter，host-only cookie 隔离，
// 脱敏简历列表与详情，审计留痕）。/api/recruit 蓝图的角色守卫在组上。
// 在线简历 PDF（/recruit/resumes/:id/pdf）见 handler_pdf.go。
// 装配点：internal/api/routes_registry.go 调 recruit.RegisterRoutes(api, rd.Session, deps.RecruitSvc)。
package recruit

import (
	"context"
	"errors"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"forklift-training/internal/authz"
	"forklift-training/internal/middleware"
	"forklift-training/internal/security"
	"forklift-training/pkg/httpx"
	"forklift-training/pkg/response"
)

// handler 招聘端 handler（脱敏读）。
type handler struct {
	svc *Service
}

// newHandler 创建 handler。
func newHandler(svc *Service) *handler {
	return &handler{svc: svc}
}

// RegisterRoutes 注册 /api/recruit 蓝图（企业招聘者工作区，角色守卫）。
func RegisterRoutes(rg *gin.RouterGroup, session *security.Session, svc *Service) {
	h := newHandler(svc)
	g := rg.Group("/recruit", middleware.JWTAuth(session), middleware.CapabilityRequired(authz.CapRecruitAccess))
	g.GET("/resumes", h.ListResumes)
	g.GET("/resumes/:id", h.GetResume)
	g.GET("/me", recruitMe)
}

// ListResumes 招聘端脱敏简历列表 GET /api/recruit/resumes
// @Summary 简历库
// @Description 招聘端分页浏览公开（visibility=open）的脱敏简历卡：姓名打码、无电话/微信/PDF/证书原图；叠加地区/岗位/证书/薪资/经验/到岗时间/用工性质筛选，updated_at DESC
// @Tags 招聘域-简历
// @Produce json
// @Security BearerAuth
// @Param page query int false "页码"
// @Param page_size query int false "每页数量"
// @Param region query string false "意向地区（市）"
// @Param position_id query int false "期望岗位 ID"
// @Param credential_id query int false "持有证书 ID"
// @Param salary_min query int false "最低薪资"
// @Param salary_max query int false "最高薪资"
// @Param experience_years query int false "经验年限"
// @Param available_in query string false "到岗时间"
// @Param job_nature query string false "用工性质"
// @Param keyword query string false "关键词（只命中姓名/期望岗位/自述/工作经历等公开字段；电话、微信、证件号不参与匹配）"
// @Success 200 {object} response.R{data=recruit.RecruitListResult} "简历列表"
// @Failure 401 {object} response.R "未认证"
// @Router /recruit/resumes [get]
// 过滤轴：region / position_id / credential_id / salary_min / salary_max / experience_years / available_in
// 默认排序 updated_at DESC（service 层保证）；读写最新，无缓存；读取后审计留痕。
func (h *handler) ListResumes(c *gin.Context) {
	params := RecruitListParams{
		Page:        httpx.QueryIntDefault(c, "page", 1),
		PageSize:    httpx.QueryIntDefault(c, "page_size", 20),
		Region:      c.Query("region"),
		AvailableIn: c.Query("available_in"),
		JobNature:   c.Query("job_nature"),
		Keyword:     c.Query("keyword"),
	}
	if v := httpx.QueryIDPtr(c, "position_id"); v != nil {
		params.PositionID = v
	}
	if v := httpx.QueryIDPtr(c, "credential_id"); v != nil {
		params.CredentialID = v
	}
	if v := httpx.QueryIntPtr(c, "salary_min"); v != nil {
		params.SalaryMin = v
	}
	if v := httpx.QueryIntPtr(c, "salary_max"); v != nil {
		params.SalaryMax = v
	}
	if v := httpx.QueryIntPtr(c, "experience_years"); v != nil {
		params.ExperienceYears = v
	} else {
		if v := httpx.QueryIntPtr(c, "experience_min"); v != nil {
			params.ExperienceMin = v
		}
		if v := httpx.QueryIntPtr(c, "experience_max"); v != nil {
			params.ExperienceMax = v
		}
	}
	// #489：当前招聘者上下文用于 contact_state 回填
	params.RecruiterID = middleware.CurrentUserID(c)
	result, err := h.svc.List(params)
	if err != nil {
		response.ServerErrorCause(c, "", err)
		return
	}
	// 审计留痕：列表实际读取的每张卡各记一次（best-effort，不影响响应）
	if len(result.Items) > 0 {
		recruiterID := middleware.CurrentUserID(c)
		ids := make([]int, 0, len(result.Items))
		for _, it := range result.Items {
			ids = append(ids, it.UserID)
		}
		h.svc.LogViews(recruiterID, ids)
	}
	response.Success(c, result)
}

// GetResume 招聘端脱敏简历详情 GET /api/recruit/resumes/:id
// @Summary 简历详情
// @Description 招聘端查看单份脱敏简历卡（与列表同一脱敏实现）；非 open 或不存在 404；读取后审计留痕
// @Tags 招聘域-简历
// @Produce json
// @Security BearerAuth
// @Param id path int true "学员 ID"
// @Success 200 {object} response.R{data=resume.RecruitResumeCard} "简历详情"
// @Failure 400 {object} response.R "简历 ID 无效"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "简历不存在"
// @Router /recruit/resumes/{id} [get]
// 与列表共用同一脱敏实现（service 层 desensitize），不存在两套逻辑；隐藏卡 404。
func (h *handler) GetResume(c *gin.Context) {
	uid, err := httpx.PathInt(c, "id", "简历 ID 无效")
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	card, err := h.svc.GetForRecruiter(uid, middleware.CurrentUserID(c))
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			response.NotFound(c, "简历不存在")
			return
		}
		response.ServerErrorCause(c, "", err)
		return
	}
	// 审计留痕：详情实际读取计一次
	h.svc.LogView(middleware.CurrentUserID(c), uid)
	response.Success(c, card)
}

// recruitMe 招聘者当前用户信息 GET /api/recruit/me（仅 recruiter 可访问）。
// @Summary 招聘者当前用户信息
// @Description 招聘者自助信息（只回 3 个字段，不是 /auth/me 的 ProfileDTO）
// @Tags 招聘域-招聘者
// @Produce json
// @Security BearerAuth
// @Success 200 {object} response.R{data=recruit.RecruitMeDTO} "招聘者信息"
// @Failure 401 {object} response.R "未认证"
// @Router /recruit/me [get]
// 响应形状是 RecruitMeDTO —— **不是** /auth/me 的 ProfileDTO（只回 3 个字段）；
// #954 片二把它从裸 handler 迁到 Endpoint 骨架，与其余端点同一条守卫链。
func recruitMe(c *gin.Context) {
	httpx.Endpoint[struct{}, RecruitMeDTO]{
		Invoke: func(_ context.Context, _ *struct{}) (*RecruitMeDTO, error) {
			return &RecruitMeDTO{
				UserID:  middleware.CurrentUserID(c),
				Account: middleware.CurrentAccount(c),
				Role:    middleware.CurrentRole(c),
			}, nil
		},
	}.Handle(c)
}
