package portalproduct

import (
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"forklift-training/internal/authz"
	"forklift-training/internal/middleware"
	"forklift-training/internal/security"
	"forklift-training/pkg/response"
)

type handler struct {
	service  *Service
	logger   *zap.Logger
	previews chan struct{}
}

type AdminList struct {
	Products     []Product                    `json:"products"`
	Categories   []Category                   `json:"categories"`
	Translations map[string]TranslationStatus `json:"translations"`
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
	admin.POST("", h.save)
	admin.PUT("/publication", h.publication)
	admin.POST("/images", h.upload)
	admin.GET("/images/:id", h.privateImage)
	admin.GET("/import/template", h.template)
	admin.POST("/import/preview", h.preview)
	admin.POST("/import/confirm", h.confirm)
	admin.POST("/:code/translation", h.queueTranslation)
	admin.POST("/:code/translation/retry", h.retryTranslation)
	admin.DELETE("/:code", h.remove)
}

func (h handler) fail(c *gin.Context, err error) {
	var invalid InputError
	switch {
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

// @Summary 管理官网产品
// @Security BearerAuth
// @Success 200 {object} response.R{data=portalproduct.AdminList}
// @Router /admin/portal-products [get]
func (h handler) list(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	// 先读状态，避免列表轮询看到「已完成」却拿到回填前的草稿版本。
	translations, err := h.service.translationStatuses(c.Request.Context())
	if err != nil {
		h.fail(c, err)
		return
	}
	products, err := h.service.List(c.Request.Context())
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, AdminList{Products: products, Categories: Categories, Translations: translations})
}

func bindJSON(c *gin.Context, data any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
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
	// 公开面：先按「已发布 live 是否引用这张图」判可见性；可见且对象已就位时
	// 302 跳到对象 URL（CDN 直出），不必把整图从对象存储读回内存。
	image, err := h.service.Image(c.Request.Context(), c.Param("id"), public)
	if err != nil {
		h.fail(c, err)
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	if public && image.StorageURL != "" {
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
