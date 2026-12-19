package portalproduct

import (
	"context"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"forklift-training/internal/authz"
	"forklift-training/internal/middleware"
	"forklift-training/internal/security"
	"forklift-training/pkg/httpx"
	"forklift-training/pkg/response"
)

type handler struct {
	service  *Service
	logger   *zap.Logger
	previews chan struct{}
}

// AdminList 管理端列表响应。
//
// 字段声明序 = 输出字节序（ADR-0009 §2），改序要同步 internal/api/envelope_registry.go 的 Keys。
//
// translations 只覆盖**当前页**的行（前端只拿它渲染本行状态与「补翻译」入口）；
// 「还有没有翻译在跑」由 translation_pending 回答——轮询判据据此决定要不要继续，
// 不必再为了知道这件事去取全表。
type AdminList struct {
	Products           []AdminProduct               `json:"products" nullability:"nonnil"`
	Page               int                          `json:"page"`
	PageSize           int                          `json:"page_size"`
	Total              int64                        `json:"total"`
	Categories         []Category                   `json:"categories"`
	Translations       map[string]TranslationStatus `json:"translations"`
	TranslationPending bool                         `json:"translation_pending"`
}

type ImageUpload struct {
	ID string `json:"id"`
}

func RegisterRoutes(api *gin.RouterGroup, session *security.Session, service *Service, logger *zap.Logger) {
	h := handler{service: service, logger: logger, previews: make(chan struct{}, 2)}
	api.GET("/portal/products", h.public)
	api.GET("/portal/products/:code", h.detail)
	api.GET("/portal/product-counts", h.counts)
	api.GET("/portal/product-images/:id", h.publicImage)

	admin := api.Group("/admin/portal-products", middleware.JWTAuth(session), middleware.CapabilityRequired(authz.CapPortalProduct))
	admin.GET("", h.list)
	admin.GET("/stats", h.stats)
	admin.GET("/:code", h.workspace)
	admin.POST("/:code/translation/review", h.decision)
	admin.POST("", h.save)
	admin.PUT("/publication", h.publication)
	admin.POST("/images", h.upload)
	admin.GET("/images/:id", h.privateImage)
	admin.GET("/import/template", h.template)
	admin.POST("/import/preview", h.preview)
	admin.POST("/import/confirm", h.confirm)
	admin.GET("/translation-audit", h.translationAudit)
	admin.POST("/translation-repairs", h.repairTranslations)
	admin.POST("/translation-confirmations", h.confirmTranslations)
	admin.POST("/:code/translation", h.queueTranslation)
	admin.POST("/:code/translation/retry", h.retryTranslation)
	admin.DELETE("/:code", h.remove)
}

func (h handler) fail(c *gin.Context, err error) {
	var invalid InputError
	switch {
	case errors.Is(err, context.Canceled) && c.Request.Context().Err() != nil:
		return
	case errors.As(err, &invalid):
		response.BadRequest(c, invalid.Error())
	case errors.Is(err, ErrNotFound):
		response.NotFound(c, err.Error())
	case errors.Is(err, ErrConflict):
		response.Conflict(c, err.Error())
	default:
		h.logger.Error("官网产品操作失败", zap.Error(err))
		response.ServerError(c, "官网产品操作失败，请稍后重试")
	}
}

// @Summary 读取官网已上架产品
// @Param category query string false "分类编号"
// @Param scope query string false "subtree 时包含子分类"
// @Success 200 {object} response.R{data=[]portalproduct.PublicProduct}
// @Router /portal/products [get]
func (h handler) public(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	items, err := h.service.public(c.Request.Context(), c.Query("category"), c.Query("scope") == "subtree")
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, items)
}

// @Summary 读取已发布产品详情
// @Param code path string true "产品编号"
// @Success 200 {object} response.R{data=portalproduct.PublicProduct}
// @Router /portal/products/{code} [get]
func (h handler) detail(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	item, err := h.service.Detail(c.Request.Context(), c.Param("code"))
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, item)
}

// @Summary 读取官网各分类已上架产品数量
// @Success 200 {object} response.R{data=map[string]int}
// @Router /portal/product-counts [get]
func (h handler) counts(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	counts, err := h.service.Counts(c.Request.Context())
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, counts)
}

// @Summary 管理官网产品（分页 + 筛选）
// @Security BearerAuth
// @Param page query int false "页码（缺省 1）"
// @Param page_size query int false "每页数量（缺省 20，上限 100；超上限回退默认值）"
// @Param keyword query string false "关键词：命中产品编号、中/英/俄名称与型号"
// @Param category query string false "分类编号（含其子分类）"
// @Param status query string false "状态 draft|online|pending|offline（省略或 all = 全部）"
// @Success 200 {object} response.R{data=portalproduct.AdminList}
// @Failure 400 {object} response.R "状态筛选值无效"
// @Param translation query string false "翻译状态"
// @Param codes query string false "指定审核产品编号，逗号分隔"
// @Param queue query string false "待审核队列"
// @Router /admin/portal-products [get]
func (h handler) list(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	page, err := h.service.adminSnapshot(c.Request.Context(), AdminListQuery{
		Page:        httpx.QueryIntDefault(c, "page", 1),
		PageSize:    httpx.QueryIntDefault(c, "page_size", adminListDefaultPageSize),
		Keyword:     c.Query("keyword"),
		Category:    c.Query("category"),
		Status:      c.Query("status"),
		Translation: c.Query("translation"),
		Queue:       c.Query("queue") == "1",
		Codes:       c.Query("codes"),
	})
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, page)
}

// codesOf 取这一页的产品编号（译文状态按它收窄）。
func codesOf(products []AdminProduct) []string {
	codes := make([]string, 0, len(products))
	for _, product := range products {
		codes = append(codes, product.Code)
	}
	return codes
}

func bindJSON(c *gin.Context, data any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	if err := c.ShouldBindJSON(data); err != nil {
		response.BadRequest(c, "请求数据不正确")
		return false
	}
	return true
}

type SaveRequest struct {
	Code    string `json:"code"`
	Version int    `json:"version"`
	Draft   Fields `json:"draft"`
}

// @Summary 保存产品草稿
// @Security BearerAuth
// @Param request body portalproduct.SaveRequest true "草稿"
// @Success 200 {object} response.R{data=portalproduct.Product}
// @Router /admin/portal-products [post]
func (h handler) save(c *gin.Context) {
	var request SaveRequest
	if !bindJSON(c, &request) {
		return
	}
	product, err := h.service.Save(c.Request.Context(), request.Code, request.Version, request.Draft)
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, product)
}

type PublicationRequest struct {
	Products []Change `json:"products"`
	Publish  *bool    `json:"publish" binding:"required"`
}

// @Summary 上架产品、发布修改或下架
// @Security BearerAuth
// @Param request body portalproduct.PublicationRequest true "发布操作"
// @Success 200 {object} response.R
// @Router /admin/portal-products/publication [put]
func (h handler) publication(c *gin.Context) {
	var request PublicationRequest
	if !bindJSON(c, &request) {
		return
	}
	if err := h.service.SetPublished(c.Request.Context(), request.Products, *request.Publish); err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, nil)
}

func openPart(c *gin.Context, name string, limit int64) (multipart.File, int64, error) {
	header, err := c.FormFile(name)
	if err != nil || header.Size < 1 {
		return nil, 0, InputError("请上传有效文件")
	}
	if header.Size > limit {
		return nil, 0, InputError("上传文件超过大小限制")
	}
	file, err := header.Open()
	return file, header.Size, err
}

// @Summary 上传产品封面
// @Security BearerAuth
// @Param file formData file true "封面"
// @Success 200 {object} response.R{data=portalproduct.ImageUpload}
// @Router /admin/portal-products/images [post]
func (h handler) upload(c *gin.Context) {
	cancel := uploadDeadline(c, 5*time.Minute)
	defer cancel()
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, MaxImageBytes+(64<<10))
	file, _, err := openPart(c, "file", MaxImageBytes)
	if err != nil {
		h.fail(c, err)
		return
	}
	defer func() { _ = file.Close() }()
	content, err := io.ReadAll(io.LimitReader(file, MaxImageBytes+1))
	if err != nil {
		h.fail(c, err)
		return
	}
	id, err := h.service.Upload(c.Request.Context(), content)
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, ImageUpload{ID: id})
}

// @Summary 读取已发布封面
// @Param id path string true "图片编号"
// @Success 200 {file} file
// @Router /portal/product-images/{id} [get]
func (h handler) publicImage(c *gin.Context) { h.image(c, true) }

// @Summary 预览产品封面
// @Security BearerAuth
// @Param id path string true "图片编号"
// @Success 200 {file} file
// @Router /admin/portal-products/images/{id} [get]
func (h handler) privateImage(c *gin.Context) { h.image(c, false) }

func (h handler) image(c *gin.Context, public bool) {
	c.Header("Cache-Control", "no-store")
	// 公开面：先按「已发布 live 是否引用这张图」判可见性；可见时
	// 302 跳到对象 URL（CDN 直出），不必把整图从对象存储读回内存。
	image, err := h.service.Image(c.Request.Context(), c.Param("id"), public)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	if public {
		// 缓存由对象 URL（CDN 的投递头）承担；本路由不缓存，保证删除/下架后 API 层立即 404。
		c.Redirect(http.StatusFound, image.StorageURL)
		return
	}
	content, mime, err := h.service.ImageContent(c.Request.Context(), image)
	if err != nil {
		h.fail(c, err)
		return
	}
	if mime == "" {
		mime = image.Type
	}
	c.Data(http.StatusOK, mime, content)
}

// @Summary 下载产品导入模板
// @Security BearerAuth
// @Success 200 {file} file
// @Router /admin/portal-products/import/template [get]
func (h handler) template(c *gin.Context) {
	data, err := Template()
	if err != nil {
		h.fail(c, err)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="portal-products.xlsx"`)
	c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data)
}

// @Summary 预检 Excel 与图片 ZIP
// @Security BearerAuth
// @Param excel formData file true "Excel"
// @Param zip formData file true "图片 ZIP"
// @Success 200 {object} response.R{data=portalproduct.Preview}
// @Router /admin/portal-products/import/preview [post]
func (h handler) preview(c *gin.Context) {
	cancel := uploadDeadline(c, 15*time.Minute)
	defer cancel()
	select {
	case h.previews <- struct{}{}:
		defer func() { <-h.previews }()
	default:
		response.TooManyRequests(c, "导入任务繁忙，请稍后再试")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, MaxArchiveBytes+MaxSpreadsheetBytes+(64<<10))
	if err := c.Request.ParseMultipartForm(2 << 20); err != nil {
		response.BadRequest(c, "请上传 Excel 和不超过 100 MB 的图片 ZIP")
		return
	}
	defer func() { _ = c.Request.MultipartForm.RemoveAll() }()
	workbook, _, err := openPart(c, "excel", MaxSpreadsheetBytes)
	if err != nil {
		h.fail(c, err)
		return
	}
	defer func() { _ = workbook.Close() }()
	archive, size, err := openPart(c, "zip", MaxArchiveBytes)
	if err != nil {
		h.fail(c, err)
		return
	}
	defer func() { _ = archive.Close() }()
	sheet, err := io.ReadAll(workbook)
	if err != nil {
		h.fail(c, err)
		return
	}
	preview, err := h.service.Preview(c.Request.Context(), middleware.CurrentUserID(c), sheet, archive, size)
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, preview)
}

func uploadDeadline(c *gin.Context, limit time.Duration) context.CancelFunc {
	deadline := time.Now().Add(limit)
	controller := http.NewResponseController(c.Writer)
	_ = controller.SetReadDeadline(deadline)
	_ = controller.SetWriteDeadline(deadline.Add(35 * time.Second))
	ctx, cancel := context.WithDeadline(c.Request.Context(), deadline)
	c.Request = c.Request.WithContext(ctx)
	return cancel
}

type ConfirmRequest struct {
	Token         string `json:"token"`
	AutoTranslate bool   `json:"auto_translate,omitempty" extensions:"x-optional"`
}

// @Summary 确认导入产品草稿
// @Security BearerAuth
// @Param request body portalproduct.ConfirmRequest true "预检凭证"
// @Success 200 {object} response.R{data=[]string}
// @Router /admin/portal-products/import/confirm [post]
func (h handler) confirm(c *gin.Context) {
	var request ConfirmRequest
	if !bindJSON(c, &request) {
		return
	}
	codes, err := h.service.Confirm(c.Request.Context(), middleware.CurrentUserID(c), request.Token, request.AutoTranslate)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.Set("audit_subjects", codes)
	response.Success(c, codes)
}

// @Summary 补齐官网产品缺失译文
// @Security BearerAuth
// @Param code path string true "产品编号"
// @Success 200 {object} response.R
// @Router /admin/portal-products/{code}/translation [post]
func (h handler) queueTranslation(c *gin.Context) {
	code := c.Param("code")
	if err := h.service.queueTranslation(c.Request.Context(), code); err != nil {
		h.fail(c, err)
		return
	}
	c.Set("audit_subjects", []string{code})
	response.Success(c, nil)
}

// @Summary 重试官网产品翻译
// @Security BearerAuth
// @Param code path string true "产品编号"
// @Success 200 {object} response.R
// @Router /admin/portal-products/{code}/translation/retry [post]
func (h handler) retryTranslation(c *gin.Context) {
	code := c.Param("code")
	if err := h.service.retryTranslation(c.Request.Context(), code); err != nil {
		h.fail(c, err)
		return
	}
	c.Set("audit_subjects", []string{code})
	response.Success(c, nil)
}

// @Summary 删除官网产品
// @Description 永久删除产品（含译文任务）；不再被其它产品/未过期导入批次引用的图片由回收任务清理。
// @Security BearerAuth
// @Param code path string true "产品编号"
// @Param version query int true "列表里看到的版本号（乐观锁）"
// @Success 200 {object} response.R
// @Router /admin/portal-products/{code} [delete]
func (h handler) remove(c *gin.Context) {
	version, err := strconv.Atoi(c.Query("version"))
	if err != nil || version < 1 {
		h.fail(c, InputError("请带上当前版本号"))
		return
	}
	code := c.Param("code")
	if err := h.service.DeleteProduct(c.Request.Context(), code, version); err != nil {
		h.fail(c, err)
		return
	}
	c.Set("audit_subjects", []string{code})
	response.Success(c, nil)
}
