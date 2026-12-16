// 本文件：积分域的学员端 HTTP 出口（ADR-0070）——/api/points 蓝图（7 条路由）。
// 装配点：internal/api/routes_registry.go 调 points.RegisterRoutes(api, rd.Session, deps.PointsSvc)。
package points

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"

	"forklift-training/internal/authz"
	"forklift-training/internal/middleware"
	"forklift-training/internal/model"
	"forklift-training/internal/security"
	"forklift-training/pkg/httpx"
	"forklift-training/pkg/response"
)

// ErrStatus 积分域哨兵→状态码表（#610，ADR-0024）：已领取/额度/余额不足/已兑换等
// 业务冲突 → 400，不存在类 → 404；未命中兜底 400——积分域 service 错误均为业务错误。
// 例外（#1098 扣罚回归域内）：ErrHrwaiUserNotFound → 404（不再是「一律 400」，与 /points/claim
// 同域同判）；ErrPenaltyNotifyFailed → 500（强一致族下扣罚整笔回滚，管理端可见原因并可重试）。
var ErrStatus = &httpx.ErrStatusTable{
	Entries: []httpx.ErrStatusEntry{
		{Sentinel: ErrTaskNotFound, Status: http.StatusNotFound},
		{Sentinel: model.ErrHrwaiUserNotFound, Status: http.StatusNotFound},
		{Sentinel: model.ErrCourseNotFound, Status: http.StatusBadRequest},
		{Sentinel: ErrCourseNotRedeemable, Status: http.StatusBadRequest},
		{Sentinel: ErrAlreadyClaimed, Status: http.StatusBadRequest},
		{Sentinel: ErrDailyClaimLimit, Status: http.StatusBadRequest},
		{Sentinel: ErrInsufficientPoints, Status: http.StatusBadRequest},
		{Sentinel: ErrAlreadyRedeemed, Status: http.StatusBadRequest},
		{Sentinel: ErrShopCategoryInvalid, Status: http.StatusBadRequest},
		{Sentinel: ErrShopSKUUnregistered, Status: http.StatusBadRequest},
		{Sentinel: ErrShopPriceSourcePinned, Status: http.StatusBadRequest},
		{Sentinel: ErrShopItemInvalid, Status: http.StatusBadRequest},
		{Sentinel: ErrPenaltyNotifyFailed, Status: http.StatusInternalServerError},
	},
	Fallback: http.StatusBadRequest,
}

// shopItemsErrStatus 在售列表的错误面（#2548）：只把「分类取值非法」当业务 400；
// DB/权益读失败不命中这张表，走端点骨架的默认 500——不给参数错误背锅。
var shopItemsErrStatus = &httpx.ErrStatusTable{
	Entries: []httpx.ErrStatusEntry{
		{Sentinel: ErrShopCategoryInvalid, Status: http.StatusBadRequest},
	},
}

// handler 积分 handler
type handler struct {
	svc *Service
}

func newHandler(svc *Service) *handler {
	return &handler{svc: svc}
}

// RegisterRoutes 注册 /api/points 蓝图（需登录，hrwai_user）
func RegisterRoutes(rg *gin.RouterGroup, session *security.Session, svc *Service) {
	h := newHandler(svc)
	g := rg.Group("/points", middleware.JWTAuth(session), middleware.CapabilityRequired(authz.CapPointsUse))
	g.GET("/balance", h.GetBalance)
	g.GET("/ledger", h.GetLedger)
	g.GET("/tasks", h.GetTasks)
	g.POST("/tasks/:code/claim", h.Claim)
	g.GET("/shop/items", h.ListShopItems)
	g.POST("/shop/course/:courseId/redeem", h.RedeemCourse)
	g.POST("/shop/:sku/redeem", h.RedeemShop)
	// 游览商城商品上报（#2550）：任务中心「游览商城」的事实入口。与 RedeemShop 同一路径段，
	// 只是动作不同；写要有自己的端点与幂等语义（重复进入 → recorded=false）。
	g.POST("/shop/:sku/browse", h.RecordMallBrowse)
}

// GetBalance 获取余额
// GetBalance 积分余额 GET /api/points/balance
// @Summary 积分余额
// @Description 学员查看自己的积分余额
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Success 200 {object} response.R{data=points.PointsBalanceResult} "余额"
// @Failure 401 {object} response.R "未认证"
// @Router /points/balance [get]
func (h *handler) GetBalance(c *gin.Context) {
	httpx.Endpoint[struct{}, PointsBalanceResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*PointsBalanceResult, error) {
			return h.svc.GetBalance(middleware.CurrentUserID(c))
		},
	}.Handle(c)
}

// GetLedger 流水
// GetLedger 积分流水 GET /api/points/ledger
// @Summary 积分流水
// @Description 学员查看自己的积分流水（分页）
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Param page query int false "页码"
// @Param page_size query int false "每页数量"
// @Param direction query string false "收支方向 in|out（省略或其它取值=不过滤）"
// @Success 200 {object} response.R{data=points.PointsLedgerResult} "流水"
// @Failure 401 {object} response.R "未认证"
// @Router /points/ledger [get]
func (h *handler) GetLedger(c *gin.Context) {
	httpx.Endpoint[struct{}, PointsLedgerResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*PointsLedgerResult, error) {
			page := httpx.QueryIntDefault(c, "page", 1)
			pageSize := httpx.QueryIntDefault(c, "page_size", 20)
			// #512：direction 收支方向筛选（"" 全部 / "in" 收入 / "out" 支出）
			direction := c.Query("direction")
			return h.svc.GetLedgerFiltered(middleware.CurrentUserID(c), page, pageSize, "", direction)
		},
	}.Handle(c)
}

// GetTasks 任务列表
// GetTasks 积分任务中心 GET /api/points/tasks
// @Summary 积分任务中心
// @Description 学员查看积分任务列表（todo/claimable/claimed 三态）
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Success 200 {object} response.R{data=points.PointsTasksResult} "任务列表"
// @Failure 401 {object} response.R "未认证"
// @Router /points/tasks [get]
func (h *handler) GetTasks(c *gin.Context) {
	httpx.Endpoint[struct{}, PointsTasksResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*PointsTasksResult, error) {
			return h.svc.GetTasks(middleware.CurrentUserID(c))
		},
	}.Handle(c)
}

// Claim 领取
// Claim 领取积分任务 POST /api/points/tasks/:code/claim
// @Summary 领取任务积分
// @Description 学员领取积分任务奖励（防双领 + 幂等）
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Param code path string true "任务编码"
// @Success 200 {object} response.R{data=points.PointsClaimResult} "已领取"
// @Failure 400 {object} response.R "已领取/额度不足"
// @Failure 401 {object} response.R "未认证"
// @Router /points/tasks/{code}/claim [post]
func (h *handler) Claim(c *gin.Context) {
	code := c.Param("code")
	if code == "" {
		response.BadRequest(c, "任务 code 不能为空")
		return
	}
	httpx.Endpoint[struct{}, PointsClaimResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*PointsClaimResult, error) {
			return h.svc.Claim(ctx, middleware.CurrentUserID(c), code)
		},
		// #610：哨兵→状态码收编至 ErrStatus（已领取类 400、任务不存在 404），文案零漂移
		ErrStatus: ErrStatus,
	}.Handle(c)
}

// RedeemCourse 兑换课程
// RedeemCourse 兑换课程 POST /api/points/shop/course/:courseId/redeem
// @Summary 兑换课程
// @Description 学员用积分兑换课程（锁 + 已拥有校验 + 幂等）
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Param courseId path int true "课程 ID"
// @Success 200 {object} response.R{data=points.RedeemResult} "兑换成功"
// @Failure 400 {object} response.R "余额不足/已拥有"
// @Failure 401 {object} response.R "未认证"
// @Router /points/shop/course/{courseId}/redeem [post]
func (h *handler) RedeemCourse(c *gin.Context) {
	courseID, err := httpx.PathInt(c, "courseId", "课程ID无效")
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	httpx.Endpoint[struct{}, RedeemResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*RedeemResult, error) {
			return h.svc.RedeemCourse(ctx, middleware.CurrentUserID(c), courseID)
		},
		// #610：哨兵→状态码收编至 ErrStatus（余额不足/已拥有等 → 400），文案零漂移
		ErrStatus: ErrStatus,
	}.Handle(c)
}

// RedeemShop 兑换商城
// RedeemShop 兑换商城商品 POST /api/points/shop/:sku/redeem
// @Summary 兑换商城商品
// @Description 学员用积分兑换商城商品（锁 + 已拥有校验 + 幂等）
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Param sku path string true "商品 SKU"
// @Success 200 {object} response.R{data=points.RedeemResult} "兑换成功"
// @Failure 400 {object} response.R "余额不足/已拥有"
// @Failure 401 {object} response.R "未认证"
// @Router /points/shop/{sku}/redeem [post]
func (h *handler) RedeemShop(c *gin.Context) {
	sku := c.Param("sku")
	if sku == "" {
		response.BadRequest(c, "sku 不能为空")
		return
	}
	httpx.Endpoint[struct{}, RedeemResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*RedeemResult, error) {
			return h.svc.RedeemShop(ctx, middleware.CurrentUserID(c), sku)
		},
		// #610：哨兵→状态码收编至 ErrStatus（余额不足/已拥有等 → 400），文案零漂移
		ErrStatus: ErrStatus,
	}.Handle(c)
}

// RecordMallBrowse 上报游览商城商品
// @Summary 上报游览商城商品
// @Description 学员打开商城商品详情即上报（#2550）：一天一件商品只记一笔，重复进入返回 recorded=false（幂等，不是错误）。可浏览性与在售列表同一谓词：未上架 / 未登记权益读者按「不存在」返回
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Param sku path string true "商品 SKU"
// @Success 200 {object} response.R{data=points.MallBrowseResult} "已记录（recorded=false 表示当日已记过）"
// @Failure 400 {object} response.R "SKU 不能为空"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "商品不存在或已下架"
// @Failure 500 {object} response.R "服务端内部错误（含可浏览性查询读不动）"
// @Router /points/shop/{sku}/browse [post]
func (h *handler) RecordMallBrowse(c *gin.Context) {
	sku := c.Param("sku")
	if sku == "" {
		response.BadRequest(c, "sku 不能为空")
		return
	}
	httpx.Endpoint[struct{}, MallBrowseResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*MallBrowseResult, error) {
			return h.svc.RecordMallView(middleware.CurrentUserID(c), sku)
		},
	}.WithSuccess(httpx.OkMsg("已记录"), http.StatusInternalServerError).
		WithSentinelsMsg(http.StatusNotFound, "商品不存在或已下架", ErrShopItemUnavailable).Handle(c)
}

// ListShopItems 商城在售列表
// @Summary 积分商城在售商品
// @Description 学员查看可兑换商品、积分价、库存与是否已拥有（已拥有与兑换判据同源）；不列未登记权益读者的行。可按分类与积分区间筛选（#2548）
// @Tags 学员端-积分
// @Produce json
// @Security BearerAuth
// @Param category query string false "商品分类 book|material|course|other（省略=不分类）"
// @Param points_min query int false "积分下限（闭区间；省略=不设下限）"
// @Param points_max query int false "积分上限（闭区间；省略=不设上限）"
// @Param keyword query string false "关键词（命中商品标题或描述；省略=不过滤）"
// @Success 200 {object} response.R{data=points.ShopItemsResult} "在售列表"
// @Failure 400 {object} response.R "分类取值非法"
// @Failure 401 {object} response.R "未认证"
// @Router /points/shop/items [get]
func (h *handler) ListShopItems(c *gin.Context) {
	httpx.Endpoint[struct{}, ShopItemsResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*ShopItemsResult, error) {
			return h.svc.ListShopItems(ctx, middleware.CurrentUserID(c), ShopItemFilter{
				Category:  c.Query("category"),
				PointsMin: httpx.QueryIntPtr(c, "points_min"),
				PointsMax: httpx.QueryIntPtr(c, "points_max"),
				Keyword:   c.Query("keyword"),
			})
		},
		ErrStatus: shopItemsErrStatus,
	}.Handle(c)
}
