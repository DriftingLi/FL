package aiassistant

import (
	"context"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"forklift-training/pkg/httpx"
	"forklift-training/pkg/response"
)

// configHandler AI 配置管理 handler。
type configHandler struct {
	svc *ConfigService
}

// newConfigHandler 创建 AI 配置管理 handler。
func newConfigHandler(svc *ConfigService) *configHandler {
	return &configHandler{svc: svc}
}

// configUpdateErrStatus 「配置不存在」→ 404（具名哨兵，ADR-0062 票9）；其余错误保持既有的
// 「更新失败: + 原文」500 形状——本票只收编那条不该出现在界面上的驱动原文，
// 「一切错误同一个码」的整端点判定随票 8（错误码规则序）逐端点做。
var configUpdateErrStatus = &httpx.ErrStatusTable{Entries: []httpx.ErrStatusEntry{
	{Sentinel: ErrAIConfigNotFound, Status: http.StatusNotFound},
	{Sentinel: nil, Status: http.StatusInternalServerError, ErrPrefix: "更新失败: "},
}}

// RegisterAdminRoutes 注册 /admin/ai-configs/* 与 /admin/ai-feature-bindings/* 子路由组。
// 必须挂在 admin 路由组下（已应用 JWTAuth + CapabilityRequired(authz.CapAIConfigManage)，#1639）。
func RegisterAdminRoutes(g *gin.RouterGroup, svc *ConfigService) {
	h := newConfigHandler(svc)

	// ===== AI 多配置管理 =====
	cfg := g.Group("/ai-configs")
	cfg.GET("", h.ListConfigs)
	cfg.POST("", h.CreateConfig)
	cfg.PUT("/:id", h.UpdateConfig)
	cfg.DELETE("/:id", h.DeleteConfig)
	cfg.POST("/:id/test", h.TestConfig)

	// ===== 功能绑定 =====
	bind := g.Group("/ai-feature-bindings")
	bind.GET("", h.ListBindings)
	bind.PUT("/:feature_key", h.SetBinding)
	bind.DELETE("/:feature_key/configs/:config_id", h.UnbindConfig)
}

// @Summary AI 配置列表
// @Description 管理员查看全部多 AI 配置（api_key 已脱敏）
// @Tags 管理端-AI配置
// @Produce json
// @Security BearerAuth
// @Success 200 {object} response.R{data=[]aiassistant.AIConfigDTO} "success"
// @Failure 401 {object} response.R "未认证"
// @Failure 500 {object} response.R "查询失败"
// @Router /admin/ai-configs [get]
// ListConfigs 列出所有配置（API Key 脱敏）GET /api/admin/ai-configs
func (h *configHandler) ListConfigs(c *gin.Context) {
	httpx.Endpoint[struct{}, []AIConfigDTO]{
		Invoke: func(ctx context.Context, _ *struct{}) (*[]AIConfigDTO, error) {
			list, err := h.svc.ListConfigs(ctx)
			if err != nil {
				return nil, err
			}
			return &list, nil
		},
		ErrStatus: httpx.ErrStatusAllPrefix(http.StatusInternalServerError, "查询失败: "),
	}.Handle(c)
}

// @Summary 新建 AI 配置
// @Description 管理员新建多 AI 配置（api_key 落库前加密），响应 data 为 null
// @Tags 管理端-AI配置
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param body body object false "配置请求 {name,api_key,base_url,model,description,reasoning_effort,temperature}"
// @Success 200 {object} response.R "配置已创建"
// @Failure 400 {object} response.R "请求参数错误"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/ai-configs [post]
// CreateConfig 新建配置 POST /api/admin/ai-configs
func (h *configHandler) CreateConfig(c *gin.Context) {
	httpx.Endpoint[createConfigReq, struct{}]{
		Parse: func(c *gin.Context) (*createConfigReq, error) {
			var req struct {
				Name            string          `json:"name" binding:"required"`
				APIKey          string          `json:"api_key" binding:"required"`
				BaseURL         string          `json:"base_url" binding:"required"`
				Model           string          `json:"model" binding:"required"`
				Description     string          `json:"description"`
				ReasoningEffort ReasoningEffort `json:"reasoning_effort" binding:"omitempty,oneof=default none low medium high max"`
				Temperature     *float64        `json:"temperature" binding:"omitempty,gte=0,lte=2"`
			}
			if err := c.ShouldBindJSON(&req); err != nil {
				return nil, httpx.BadRequest("请求参数错误: " + err.Error())
			}
			return &createConfigReq{Name: req.Name, APIKey: req.APIKey, BaseURL: req.BaseURL, Model: req.Model,
				Description: req.Description, ReasoningEffort: req.ReasoningEffort, Temperature: req.Temperature}, nil
		},
		Invoke: func(ctx context.Context, req *createConfigReq) (*struct{}, error) {
			return &struct{}{}, h.svc.CreateConfig(ctx, req.Name, req.APIKey, req.BaseURL, req.Model, req.Description, req.ReasoningEffort, req.Temperature)
		},
		ErrStatus: httpx.ErrStatusAllPrefix(http.StatusInternalServerError, "创建失败: "),
		Render: func(c *gin.Context, _ *createConfigReq, _ *struct{}) {
			response.SuccessWithMsg(c, "配置已创建", nil)
		},
	}.Handle(c)
}

// @Summary 更新 AI 配置
// @Description 管理员更新配置（api_key 为空表示不修改），响应 data 为 null
// @Tags 管理端-AI配置
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param id path int true "配置 ID"
// @Param body body object false "配置请求 {name,api_key,base_url,model,description,is_active,reasoning_effort,temperature}"
// @Success 200 {object} response.R "配置已更新"
// @Failure 400 {object} response.R "请求参数错误"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "配置不存在"
// @Router /admin/ai-configs/{id} [put]
// UpdateConfig 更新配置（api_key 为空表示不修改）PUT /api/admin/ai-configs/:id
func (h *configHandler) UpdateConfig(c *gin.Context) {
	httpx.Endpoint[updateConfigReq, struct{}]{
		Parse: func(c *gin.Context) (*updateConfigReq, error) {
			id, err := httpx.PathInt(c, "id", "无效的 id")
			if err != nil {
				return nil, err
			}
			var body struct {
				Name            string           `json:"name" binding:"required"`
				APIKey          string           `json:"api_key"`
				BaseURL         string           `json:"base_url" binding:"required"`
				Model           string           `json:"model" binding:"required"`
				Description     string           `json:"description"`
				IsActive        *bool            `json:"is_active"`
				ReasoningEffort *ReasoningEffort `json:"reasoning_effort" binding:"omitempty,oneof=default none low medium high max"`
				// 三态由 OptionalFloat 承载（键缺失 / 有值 / 显式 null），见其类型注释。
				// 范围在下面手判：validator 对自定义解码类型的拆包行为不可依赖。
				Temperature OptionalFloat `json:"temperature"`
			}
			if err := c.ShouldBindJSON(&body); err != nil {
				return nil, httpx.BadRequest("请求参数错误: " + err.Error())
			}
			if body.Temperature.Value != nil {
				if v := *body.Temperature.Value; v < 0 || v > 2 {
					return nil, httpx.BadRequest("temperature 必须在 0 到 2 之间")
				}
			}
			return &updateConfigReq{ID: id, Name: body.Name, APIKey: body.APIKey, BaseURL: body.BaseURL, Model: body.Model,
				Description: body.Description, IsActive: body.IsActive, ReasoningEffort: body.ReasoningEffort,
				Temperature: body.Temperature}, nil
		},
		Invoke: func(ctx context.Context, req *updateConfigReq) (*struct{}, error) {
			return &struct{}{}, h.svc.UpdateConfig(ctx, req.ID, req.Name, req.APIKey, req.BaseURL, req.Model, req.Description, req.IsActive, req.ReasoningEffort, req.Temperature)
		},
		ErrStatus: configUpdateErrStatus,
		Render: func(c *gin.Context, _ *updateConfigReq, _ *struct{}) {
			response.SuccessWithMsg(c, "配置已更新", nil)
		},
	}.Handle(c)
}

// @Summary 删除 AI 配置
// @Description 管理员删除配置（被功能绑定时拒绝），响应 data 为 null
// @Tags 管理端-AI配置
// @Produce json
// @Security BearerAuth
// @Param id path int true "配置 ID"
// @Success 200 {object} response.R "配置已删除"
// @Failure 400 {object} response.R "配置被绑定/不存在"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/ai-configs/{id} [delete]
// DeleteConfig 删除配置（被绑定时拒绝）DELETE /api/admin/ai-configs/:id
func (h *configHandler) DeleteConfig(c *gin.Context) {
	httpx.Endpoint[int, struct{}]{
		Parse: httpx.ParseParam(httpx.PathInt, "id", "无效的 id"),
		Invoke: func(ctx context.Context, req *int) (*struct{}, error) {
			return &struct{}{}, h.svc.DeleteConfig(ctx, *req)
		},
	}.WithSuccess(httpx.OkMsgNoData("配置已删除"), http.StatusBadRequest).Handle(c)
}

// @Summary 测试 AI 配置连通性
// @Description 管理员测试指定配置能否调通（失败即 400），响应 data 为 null
// @Tags 管理端-AI配置
// @Produce json
// @Security BearerAuth
// @Param id path int true "配置 ID"
// @Param structured query bool false "使用估值结构化输出探测"
// @Success 200 {object} response.R "连接成功"
// @Failure 400 {object} response.R "配置不存在/连接失败"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/ai-configs/{id}/test [post]
// TestConfig 测试指定配置的连通性 POST /api/admin/ai-configs/:id/test
// 建client/超时纪律在 ConfigService.TestConfig 单点，handler 不再内联。
func (h *configHandler) TestConfig(c *gin.Context) {
	cfgID, err := httpx.PathInt(c, "id", "无效的 id")
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	probe := h.svc.TestConfig
	if c.Query("structured") == "true" {
		probe = h.svc.TestValuationOutput
	}
	if err := probe(c.Request.Context(), cfgID); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			response.BadRequest(c, "配置不存在")
			return
		}
		response.BadRequest(c, "连接失败: "+err.Error())
		return
	}
	response.SuccessWithMsg(c, "连接成功", nil)
}

// @Summary AI 功能绑定列表
// @Description 管理员查看全部 AI 功能的绑定情况
// @Tags 管理端-AI配置
// @Produce json
// @Security BearerAuth
// @Success 200 {object} response.R{data=[]aiassistant.FeatureBindingDTO} "success"
// @Failure 401 {object} response.R "未认证"
// @Failure 500 {object} response.R "查询失败"
// @Router /admin/ai-feature-bindings [get]
// ListBindings 列出所有 AI 功能的绑定情况 GET /api/admin/ai-feature-bindings
func (h *configHandler) ListBindings(c *gin.Context) {
	httpx.Endpoint[struct{}, []FeatureBindingDTO]{
		Invoke: func(ctx context.Context, _ *struct{}) (*[]FeatureBindingDTO, error) {
			list, err := h.svc.ListBindings(ctx)
			if err != nil {
				return nil, err
			}
			return &list, nil
		},
		ErrStatus: httpx.ErrStatusAllPrefix(http.StatusInternalServerError, "查询失败: "),
	}.Handle(c)
}

// @Summary 设置 AI 功能绑定
// @Description 绑定功能到指定配置（config_id=0 表示解除绑定），响应 data 为 null
// @Tags 管理端-AI配置
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param feature_key path string true "功能键"
// @Param body body object false "绑定请求 {config_id}"
// @Success 200 {object} response.R "绑定已更新"
// @Failure 400 {object} response.R "请求参数错误"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/ai-feature-bindings/{feature_key} [put]
// SetBinding 绑定功能到指定配置 PUT /api/admin/ai-feature-bindings/:feature_key
// Body: {"config_id": 1}；config_id=0 表示解除绑定（单绑定清空，多绑定清空所有）
func (h *configHandler) SetBinding(c *gin.Context) {
	httpx.Endpoint[setBindingReq, struct{}]{
		Parse: func(c *gin.Context) (*setBindingReq, error) {
			var body struct {
				ConfigID int `json:"config_id"`
			}
			if err := c.ShouldBindJSON(&body); err != nil {
				return nil, httpx.BadRequest("请求参数错误: " + err.Error())
			}
			return &setBindingReq{FeatureKey: c.Param("feature_key"), ConfigID: body.ConfigID}, nil
		},
		Invoke: func(ctx context.Context, req *setBindingReq) (*struct{}, error) {
			return &struct{}{}, h.svc.SetBinding(ctx, req.FeatureKey, req.ConfigID)
		},
	}.WithSuccess(httpx.OkMsgNoData("绑定已更新"), http.StatusBadRequest).Handle(c)
}

// @Summary 解除 AI 功能的多绑定单项
// @Description 解除指定功能与指定配置的绑定，响应 data 为 null
// @Tags 管理端-AI配置
// @Produce json
// @Security BearerAuth
// @Param feature_key path string true "功能键"
// @Param config_id path int true "配置 ID"
// @Success 200 {object} response.R "已解除绑定"
// @Failure 400 {object} response.R "请求参数错误"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/ai-feature-bindings/{feature_key}/configs/{config_id} [delete]
// UnbindConfig 解除多绑定功能的单个配置绑定 DELETE /api/admin/ai-feature-bindings/:feature_key/configs/:config_id
func (h *configHandler) UnbindConfig(c *gin.Context) {
	httpx.Endpoint[unbindConfigReq, struct{}]{
		Parse: func(c *gin.Context) (*unbindConfigReq, error) {
			id, err := httpx.PathInt(c, "config_id", "无效的 config_id")
			if err != nil {
				return nil, err
			}
			return &unbindConfigReq{FeatureKey: c.Param("feature_key"), ConfigID: id}, nil
		},
		Invoke: func(ctx context.Context, req *unbindConfigReq) (*struct{}, error) {
			return &struct{}{}, h.svc.UnbindConfig(ctx, req.FeatureKey, req.ConfigID)
		},
	}.WithSuccess(httpx.OkMsgNoData("已解除绑定"), http.StatusBadRequest).Handle(c)
}

// ===== Endpoint 请求类型 =====

// idParam :id 路径整型请求（域包各自持有同名私有副本；管理域那份在 internal/admin/handler.go:544 原 internal/api/admin.go:874 的共享私有类型；域包不得引用装配根的私有名，
// 故在本包落一份 1 字段副本 —— 形状与语义逐字一致）。

// createConfigReq 新建 AI 配置请求体。
type createConfigReq struct {
	Name            string
	APIKey          string
	BaseURL         string
	Model           string
	Description     string
	ReasoningEffort ReasoningEffort
	Temperature     *float64
}

// updateConfigReq 更新 AI 配置请求（路径 id + body）。
// Temperature 是三态（键缺失 / 有值 / null 清空），语义见 OptionalFloat。
type updateConfigReq struct {
	ID              int
	Name            string
	APIKey          string
	BaseURL         string
	Model           string
	Description     string
	IsActive        *bool
	ReasoningEffort *ReasoningEffort
	Temperature     OptionalFloat
}

// setBindingReq 设置功能绑定请求（路径 feature_key + body config_id）。
type setBindingReq struct {
	FeatureKey string
	ConfigID   int
}

// unbindConfigReq 解除配置绑定请求（路径 feature_key + config_id）。
type unbindConfigReq struct {
	FeatureKey string
	ConfigID   int
}
