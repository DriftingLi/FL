// Package featured 内容精选 HTTP 出口（公开 + 管理端两组，ADR-0047 §6 域路由注册表）。
// 路由清单的唯一真源是本文件的 RegisterRoutes（逐条注册），这里不重复条数：
// 数字形式的「N 条」在加端点时不会有人来改，只会变成一句读起来像事实的谎。
package featured

import (
	"context"
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	"forklift-training/internal/authz"
	"forklift-training/internal/filestore"
	"forklift-training/internal/middleware"
	"forklift-training/internal/security"
	"forklift-training/pkg/httpx"
	"forklift-training/pkg/response"
)

// VditorUploader 注入的 Vditor 上传适配器（实现在 backend/internal/api/vditor_upload.go，信封单点）。
type VditorUploader func(c *gin.Context, fileSvc *filestore.FileStore, saver func(content []byte, filename string) (string, error))

// handler 内容精选 handler。
type handler struct {
	svc      *Service
	fileSvc  *filestore.FileStore
	uploader VditorUploader
}

// newHandler 创建内容精选 handler。
func newHandler(svc *Service, fileSvc *filestore.FileStore, uploader VditorUploader) *handler {
	return &handler{svc: svc, fileSvc: fileSvc, uploader: uploader}
}

// RegisterRoutes 注册内容精选路由（公开 + 管理端）。
func RegisterRoutes(rg *gin.RouterGroup, session *security.Session, svc *Service, fileSvc *filestore.FileStore, uploader VditorUploader) {
	h := newHandler(svc, fileSvc, uploader)

	// ===== 公开接口（无鉴权）=====
	rg.GET("/featured-contents", h.GetPublicList)
	rg.GET("/featured-content/:id", h.GetPublicDetail)
	rg.POST("/featured-content/:id/view", h.IncrementViewCount)

	// ===== 管理端接口（#1639：内容精选自成一片侧栏叶子）=====
	g := rg.Group("/admin", middleware.JWTAuth(session), middleware.CapabilityRequired(authz.CapFeaturedManage))
	g.GET("/featured-contents", h.AdminList)
	g.GET("/featured-content/:id", h.AdminDetail)
	g.POST("/featured-content", h.Create)
	g.PUT("/featured-content/:id", h.Update)
	g.DELETE("/featured-content/:id", h.Delete)
	g.POST("/featured-content/:id/publish", h.Publish)
	g.POST("/featured-content/upload-image", h.UploadImage)
	g.POST("/featured-content/upload-docx", h.UploadDocx)
	g.POST("/featured-content/reconvert", h.ReconvertDocx)
}

// GetPublicList 精选内容列表
// @Summary 精选内容列表（公开）
// @Description 仅已发布内容，支持按语言、分类与排序（latest 按时间/hot 按浏览量）过滤；默认 language=zh，英文内容使用 language=en，俄文内容使用 language=ru
// @Tags 学员端-精选内容
// @Accept json
// @Produce json
// @Param page query int false "页码" default(1)
// @Param page_size query int false "每页条数" default(10)
// @Param category query string false "分类 company|industry|product|news|exam|notice|english（省略=该语言全部分类）"
// @Param language query string false "语言 zh|en|ru（默认 zh）"
// @Param sort query string false "排序 latest|hot" default(latest)
// @Success 200 {object} response.R{data=featured.FeaturedContentPageResult} "success"
// @Router /featured-contents [get]
func (h *handler) GetPublicList(c *gin.Context) {
	httpx.Endpoint[featuredListReq, FeaturedContentPageResult]{
		Parse: func(c *gin.Context) (*featuredListReq, error) {
			return &featuredListReq{
				Page:     httpx.QueryIntDefault(c, "page", 1),
				PageSize: httpx.QueryIntDefault(c, "page_size", 10),
				Category: c.Query("category"),
				Language: c.Query("language"),
				Sort:     c.Query("sort"),
			}, nil
		},
		Invoke: func(ctx context.Context, req *featuredListReq) (*FeaturedContentPageResult, error) {
			result, err := h.svc.GetPublicList(req.Page, req.PageSize, req.Category, req.Language, req.Sort)
			if err != nil {
				return nil, err
			}
			return &result, nil
		},
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedLanguageInvalid, http.StatusBadRequest).Handle(c)
}

// GetPublicDetail 精选内容详情
// @Summary 精选内容详情（公开）
// @Description 含相关资讯与上下篇；no_view=1 时不计 view_count
// @Tags 学员端-精选内容
// @Accept json
// @Produce json
// @Param id path int true "内容ID"
// @Param no_view query string false "1 不计数"
// @Success 200 {object} response.R{data=featured.FeaturedContentDetailDTO} "success"
// @Failure 404 {object} response.R "不存在"
// @Router /featured-content/{id} [get]
func (h *handler) GetPublicDetail(c *gin.Context) {
	httpx.Endpoint[featuredDetailReq, FeaturedContentDetailDTO]{
		Parse: func(c *gin.Context) (*featuredDetailReq, error) {
			id, err := httpx.PathInt(c, "id", "内容ID无效")
			if err != nil {
				return nil, err
			}
			return &featuredDetailReq{ID: id, CountView: c.Query("no_view") != "1"}, nil
		},
		Invoke: func(ctx context.Context, req *featuredDetailReq) (*FeaturedContentDetailDTO, error) {
			return h.svc.GetPublicDetail(req.ID, req.CountView)
		},
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedContentNotFound, http.StatusNotFound).Handle(c)
}

// IncrementViewCount 精选阅读量
// @Summary 增加精选阅读量
// @Description 客户端 hydration 后计数
// @Tags 学员端-精选内容
// @Accept json
// @Produce json
// @Param id path int true "内容ID"
// @Success 200 {object} response.R "success"
// @Failure 404 {object} response.R "不存在"
// @Router /featured-content/{id}/view [post]
func (h *handler) IncrementViewCount(c *gin.Context) {
	httpx.Endpoint[featuredIDReq, viewCountResp]{
		Parse: func(c *gin.Context) (*featuredIDReq, error) {
			id, err := httpx.PathInt(c, "id", "内容ID无效")
			if err != nil {
				return nil, err
			}
			return &featuredIDReq{ID: id}, nil
		},
		Invoke: func(ctx context.Context, req *featuredIDReq) (*viewCountResp, error) {
			count, err := h.svc.IncrementViewCount(req.ID)
			if err != nil {
				return nil, err
			}
			return &viewCountResp{ID: req.ID, Count: count}, nil
		},
		ErrStatus: &httpx.ErrStatusTable{Entries: []httpx.ErrStatusEntry{
			{Sentinel: ErrFeaturedContentNotFound, Status: http.StatusNotFound},
			{Sentinel: nil, Status: http.StatusInternalServerError},
		}},
		Render: func(c *gin.Context, _ *featuredIDReq, resp *viewCountResp) {
			response.Success(c, gin.H{"content_id": resp.ID, "view_count": resp.Count})
		},
	}.Handle(c)
}

// @Summary 精选内容列表（管理端）
// @Description 管理端列表（含草稿与定时中），支持语言、分类、状态与转换状态过滤（state = draft/scheduled/published，docx_convert_status = pending/ready/failed）；默认 language=zh，英文内容使用 language=en，俄文内容使用 language=ru
// @Tags 管理端-精选内容
// @Produce json
// @Security BearerAuth
// @Param page query int false "页码" default(1)
// @Param page_size query int false "每页条数" default(10)
// @Param category query string false "分类 company|industry|product|news|exam|notice|english（省略=该语言全部分类）"
// @Param language query string false "语言 zh|en|ru（默认 zh）"
// @Param state query string false "状态：draft 草稿 / scheduled 定时中 / published 已发布（空 = 全部）"
// @Param docx_convert_status query string false "Word 转换状态：pending 转换中 / ready 已就绪 / failed 转换失败（空 = 全部；markdown 文章不会命中任何一档）"
// @Success 200 {object} response.R{data=featured.FeaturedContentAdminPageResult} "success"
// @Failure 400 {object} response.R "状态过滤无效 / 转换状态过滤无效"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/featured-contents [get]
// AdminList 管理端列表（含草稿与定时中）GET /api/admin/featured-contents
func (h *handler) AdminList(c *gin.Context) {
	httpx.Endpoint[adminFeaturedListReq, FeaturedContentAdminPageResult]{
		Parse: func(c *gin.Context) (*adminFeaturedListReq, error) {
			return &adminFeaturedListReq{
				Page:              httpx.QueryIntDefault(c, "page", 1),
				PageSize:          httpx.QueryIntDefault(c, "page_size", 10),
				Category:          c.Query("category"),
				State:             c.Query("state"),
				Language:          c.Query("language"),
				DocxConvertStatus: c.Query("docx_convert_status"),
			}, nil
		},
		Invoke: func(ctx context.Context, req *adminFeaturedListReq) (*FeaturedContentAdminPageResult, error) {
			result, err := h.svc.AdminList(req.Page, req.PageSize, FeaturedAdminListQuery{
				Category:          req.Category,
				State:             req.State,
				Language:          req.Language,
				DocxConvertStatus: req.DocxConvertStatus,
			})
			if err != nil {
				return nil, err
			}
			return &result, nil
		},
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedStateInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedDocxConvertStatusInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedLanguageInvalid, http.StatusBadRequest).Handle(c)
}

// @Summary 精选内容详情（管理端）
// @Description 管理端详情（列表项 + 正文，无相关资讯与上下篇）
// @Tags 管理端-精选内容
// @Produce json
// @Security BearerAuth
// @Param id path int true "内容 ID"
// @Success 200 {object} response.R{data=featured.FeaturedContentAdminDetailDTO} "success"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "内容不存在"
// @Router /admin/featured-content/{id} [get]
// AdminDetail 管理端详情 GET /api/admin/featured-content/:id
func (h *handler) AdminDetail(c *gin.Context) {
	httpx.Endpoint[featuredIDReq, FeaturedContentAdminDetailDTO]{
		Parse: parseFeaturedID,
		Invoke: func(ctx context.Context, req *featuredIDReq) (*FeaturedContentAdminDetailDTO, error) {
			return h.svc.AdminDetail(req.ID)
		},
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedContentNotFound, http.StatusNotFound).Handle(c)
}

// @Summary 创建精选内容
// @Description 管理员创建内容（status 缺省为草稿）
// @Tags 管理端-精选内容
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param body body object false "内容输入 {title,category,language,summary,cover_image,content,content_type,docx_url,source,status,sort_order,published_at}"
// @Success 201 {object} response.R{data=featured.FeaturedContentAdminDetailDTO} "内容创建成功"
// @Failure 400 {object} response.R "请求数据无效 / 标题不能为空 / 分类无效 / 图片地址无效 / 正文类型无效 / 文档地址无效 / 发布时间无效 / 草稿不能指定发布时间"
// @Failure 401 {object} response.R "未认证"
// @Failure 500 {object} response.R "服务器内部错误（写库失败等真故障，不再冒充参数错误）"
// @Router /admin/featured-content [post]
// Create 创建内容精选 POST /api/admin/featured-content
func (h *handler) Create(c *gin.Context) {
	httpx.Endpoint[FeaturedContentInput, FeaturedContentAdminDetailDTO]{
		Parse: func(c *gin.Context) (*FeaturedContentInput, error) {
			return httpx.BindJSONMsg[FeaturedContentInput](c, "请求数据无效")
		},
		Invoke: func(ctx context.Context, req *FeaturedContentInput) (*FeaturedContentAdminDetailDTO, error) {
			return h.svc.Create(*req)
		},
		// 默认面由 400 改 500：旧形状「一格 400」把写库故障也答成参数错误（与第 3 族
		// 「输入不合法不再冒充服务端故障」互为镜像）。三条输入事实现已具名，各自落 400。
	}.WithSuccess(httpx.Created("内容创建成功"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedTitleRequired, http.StatusBadRequest).
		WithSentinel(ErrFeaturedCategoryInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedLanguageInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedImageInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedContentTypeInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedDocxURLInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedPublishTimeInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedDraftWithPublishTime, http.StatusBadRequest).Handle(c)
}

// @Summary 更新精选内容
// @Description 管理员更新内容（未携带的字段保留现状）
// @Tags 管理端-精选内容
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param id path int true "内容 ID"
// @Param body body object false "内容输入 {title,category,language,summary,cover_image,content,content_type,docx_url,source,status,sort_order,published_at}"
// @Success 200 {object} response.R{data=featured.FeaturedContentAdminDetailDTO} "内容更新成功"
// @Failure 400 {object} response.R "请求数据无效 / 分类无效 / 图片地址无效 / 正文类型无效 / 文档地址无效 / 发布时间无效 / 草稿不能指定发布时间"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "内容不存在"
// @Failure 500 {object} response.R "服务器内部错误"
// @Router /admin/featured-content/{id} [put]
// Update 更新内容精选 PUT /api/admin/featured-content/:id
func (h *handler) Update(c *gin.Context) {
	httpx.Endpoint[featuredUpdateReq, FeaturedContentAdminDetailDTO]{
		Parse: parseFeaturedUpdate,
		Invoke: func(ctx context.Context, req *featuredUpdateReq) (*FeaturedContentAdminDetailDTO, error) {
			return h.svc.Update(req.ID, req.Input)
		},
		// 同 Create 一处：默认面 400 曾把「内容不存在」与写库故障一起答成参数错误。
	}.WithSuccess(httpx.OkMsg("内容更新成功"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedContentNotFound, http.StatusNotFound).
		WithSentinel(ErrFeaturedCategoryInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedLanguageInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedImageInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedContentTypeInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedDocxURLInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedPublishTimeInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedDraftWithPublishTime, http.StatusBadRequest).Handle(c)
}

// @Summary 删除精选内容
// @Description 管理员删除内容，返回被删除的 content_id
// @Tags 管理端-精选内容
// @Produce json
// @Security BearerAuth
// @Param id path int true "内容 ID"
// @Success 200 {object} response.R{data=featured.FeaturedDeleteResult} "内容删除成功"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "内容不存在"
// @Router /admin/featured-content/{id} [delete]
// Delete 删除内容精选 DELETE /api/admin/featured-content/:id
func (h *handler) Delete(c *gin.Context) {
	httpx.Endpoint[featuredIDReq, FeaturedDeleteResult]{
		Parse: parseFeaturedID,
		Invoke: func(ctx context.Context, req *featuredIDReq) (*FeaturedDeleteResult, error) {
			return h.svc.Delete(req.ID)
		},
	}.WithSuccess(httpx.OkMsg("内容删除成功"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedContentNotFound, http.StatusNotFound).Handle(c)
}

// @Summary 发布精选内容
// @Description 发布内容：无 body = 立即发布；带 {published_at} 时按发布时间落定（未来时间 = 转为定时中）
// @Tags 管理端-精选内容
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param id path int true "内容 ID"
// @Param body body object false "可选 {published_at}"
// @Success 200 {object} response.R{data=featured.FeaturedContentAdminDetailDTO} "内容发布成功"
// @Failure 400 {object} response.R "请求数据无效 / 发布时间无效"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "内容不存在"
// @Router /admin/featured-content/{id}/publish [post]
// Publish 发布内容精选 POST /api/admin/featured-content/:id/publish
func (h *handler) Publish(c *gin.Context) {
	httpx.Endpoint[featuredPublishReq, FeaturedContentAdminDetailDTO]{
		Parse: parseFeaturedPublish,
		Invoke: func(ctx context.Context, req *featuredPublishReq) (*FeaturedContentAdminDetailDTO, error) {
			return h.svc.Publish(req.ID, req.PublishedAt)
		},
	}.WithSuccess(httpx.OkMsg("内容发布成功"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedContentNotFound, http.StatusNotFound).
		WithSentinel(ErrFeaturedPublishTimeInvalid, http.StatusBadRequest).Handle(c)
}

// @Summary 上传精选内容图片
// @Description Markdown 编辑器内嵌图 + 封面上传；返回 Vditor 约定的**非统一信封**响应 {msg,code,data:{errFiles,succMap}}（code=0 表示成功）
// @Tags 管理端-精选内容
// @Accept multipart/form-data
// @Produce json
// @Security BearerAuth
// @Param file formData file true "图片文件"
// @Success 200 {object} map[string]any "Vditor 响应（非统一信封）"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/featured-content/upload-image [post]
// UploadImage 上传图片（Markdown 编辑器内嵌 + 封面）POST /api/admin/featured-content/upload-image
// 返回 Vditor 期望的响应格式：{ msg: "", code: 0, data: { errFiles: [], succMap: { "name": "url" } } }
func (h *handler) UploadImage(c *gin.Context) {
	// 封面/内嵌图存 featured 目录（Service.SaveImage 单点）
	h.uploader(c, h.fileSvc, h.svc.SaveImage)
}

// @Summary 上传精选内容 docx 文档
// @Description 导入原始 .docx（不转 Markdown）：返回文件 URL，随文章以 content_type=docx 提交；单文件 ≤50MB
// @Tags 管理端-精选内容
// @Accept multipart/form-data
// @Produce json
// @Security BearerAuth
// @Param file formData file true ".docx 文件"
// @Success 200 {object} response.R{data=featured.FeaturedDocxUploadResult} "success"
// @Failure 400 {object} response.R "未找到上传文件 / 文档地址无效 / 文档超过 50MB"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/featured-content/upload-docx [post]
// UploadDocx 上传 docx 文档 POST /api/admin/featured-content/upload-docx
//
// 不复用 uploadVditorImage：那条路的校验是 ValidateImage（只放图片类别），
// 且响应是 Vditor 约定的非统一信封；本端点服务于本仓自己的类型切换表单。
func (h *handler) UploadDocx(c *gin.Context) {
	httpx.Endpoint[struct{}, FeaturedDocxUploadResult]{
		Invoke: func(ctx context.Context, _ *struct{}) (*FeaturedDocxUploadResult, error) {
			file, err := c.FormFile("file")
			if err != nil {
				return nil, httpx.BadRequest("未找到上传文件")
			}
			content, err := filestore.ReadMultipartFile(file)
			if err != nil {
				return nil, httpx.BadRequest("读取文件失败")
			}
			// 上传即转（ADR-0114 决定 2）：落原文的同时把转换排出去，响应带回此刻的状态。
			return h.svc.UploadDocx(content, file.Filename)
		},
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedDocxURLInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedDocxTooLarge, http.StatusBadRequest).Handle(c)
}

// @Summary 重转精选内容的 Word 正文
// @Description 按 id 重转（单篇与批量同一入口）：请求带一个或多个 content_ids（去重后最多 200 个），逐篇回执状态与原因。转换异步执行，回执里是此刻的状态（pending）；一篇失败不影响其余。
// @Tags 管理端-精选内容
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param body body object true "内容 ID 列表 {content_ids:[1,2,3]}（去重后 ≤ 200）"
// @Success 200 {object} response.R{data=featured.FeaturedReconvertResult} "已排队重转"
// @Failure 400 {object} response.R "请求数据无效 / content_ids 为空 / content_ids 超过 200 个"
// @Failure 401 {object} response.R "未认证"
// @Router /admin/featured-content/reconvert [post]
// ReconvertDocx 按 id 重转 Word 正文 POST /api/admin/featured-content/reconvert
//
// 单篇不另开端点：前端「单篇重转」就是只发一个 id 的批量，两条路若各写一份实现，
// 「单篇能重转、批量里那篇却不行」这类分叉迟早出现（#2980 的票面要求就是同一个入口）。
func (h *handler) ReconvertDocx(c *gin.Context) {
	httpx.Endpoint[featuredReconvertReq, FeaturedReconvertResult]{
		Parse: func(c *gin.Context) (*featuredReconvertReq, error) {
			body, err := httpx.BindJSONMsg[featuredReconvertBody](c, "请求数据无效")
			if err != nil {
				return nil, err
			}
			return &featuredReconvertReq{ContentIDs: body.ContentIDs}, nil
		},
		Invoke: func(ctx context.Context, req *featuredReconvertReq) (*FeaturedReconvertResult, error) {
			return h.svc.ReconvertDocxContents(req.ContentIDs)
		},
	}.WithSuccess(httpx.OkMsg("已排队重转"), http.StatusInternalServerError).
		WithSentinel(ErrFeaturedReconvertIDsInvalid, http.StatusBadRequest).
		WithSentinel(ErrFeaturedReconvertIDsTooMany, http.StatusBadRequest).Handle(c)
}

// featuredListReq 公开内容精选列表查询参数。
type featuredListReq struct {
	Page     int
	PageSize int
	Category string
	Language string
	Sort     string
}

// adminFeaturedListReq 管理端内容精选列表查询参数。
type adminFeaturedListReq struct {
	Page              int
	PageSize          int
	Category          string
	State             string
	Language          string
	DocxConvertStatus string
}

// featuredReconvertBody 重转请求体：id 列表（单篇 = 一条）。
type featuredReconvertBody struct {
	ContentIDs []int `json:"content_ids"`
}

// featuredReconvertReq 重转请求（解析后）。
type featuredReconvertReq struct {
	ContentIDs []int
}

// featuredDetailReq 内容详情请求（id + countView）。
type featuredDetailReq struct {
	ID        int
	CountView bool
}

// featuredIDReq 仅 ID 的请求（详情/删除/发布/计数）。
type featuredIDReq struct {
	ID int
}

// featuredPublishReq 发布请求（id + 可选发布时间；无 body = 立即发布）。
type featuredPublishReq struct {
	ID          int
	PublishedAt *string
}

// featuredUpdateReq 更新请求（id + typed input）。
type featuredUpdateReq struct {
	ID    int
	Input FeaturedContentUpdateInput
}

// viewCountResp 计数响应（content_id + view_count）。
type viewCountResp struct {
	ID    int
	Count int
}

func parseFeaturedID(c *gin.Context) (*featuredIDReq, error) {
	id, err := httpx.PathInt(c, "id", "内容ID无效")
	if err != nil {
		return nil, err
	}
	return &featuredIDReq{ID: id}, nil
}

// parseFeaturedPublish 发布请求的解析面：**body 可省略**（无 body = 立即发布）。
//
// 不用 BindJSONMsg 的理由：它把空 body 当解析失败回 400，而现有客户端发的正是无 body 的
// POST。只有「带了 body 且解析不出来」才判 400；chunked 的空 body（ContentLength = -1）
// 读成 EOF 同样放行。
func parseFeaturedPublish(c *gin.Context) (*featuredPublishReq, error) {
	id, err := httpx.PathInt(c, "id", "内容ID无效")
	if err != nil {
		return nil, err
	}
	var body struct {
		PublishedAt *string `json:"published_at"`
	}
	if c.Request.ContentLength != 0 {
		if err := c.ShouldBindJSON(&body); err != nil && !errors.Is(err, io.EOF) {
			return nil, httpx.BadRequest("请求数据无效")
		}
	}
	return &featuredPublishReq{ID: id, PublishedAt: body.PublishedAt}, nil
}

func parseFeaturedUpdate(c *gin.Context) (*featuredUpdateReq, error) {
	id, err := httpx.PathInt(c, "id", "内容ID无效")
	if err != nil {
		return nil, err
	}
	input, err := httpx.BindJSONMsg[FeaturedContentUpdateInput](c, "请求数据无效")
	if err != nil {
		return nil, err
	}
	return &featuredUpdateReq{ID: id, Input: *input}, nil
}
