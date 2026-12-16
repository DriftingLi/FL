// Package course 课程域：HTTP 出口（handler）与课程/章节读面。
//
// 本包是 internal/<域> 形态的样板之一（ADR-0070）：handler.go 是 HTTP 出口，go / admin_go
// 是域实现，list.go / mount_scope.go / slide_renderer.go 是同域协作件。
package course

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"

	"forklift-training/internal/middleware"
	"forklift-training/internal/model"
	"forklift-training/internal/security"
	"forklift-training/pkg/httpx"
	"forklift-training/pkg/response"
)

// handler 学员侧课程 handler。
type handler struct {
	svc *Service
}

// newHandler 创建学员侧课程 handler。
func newHandler(svc *Service) *handler {
	return &handler{svc: svc}
}

// RegisterRoutes 注册 /api/courses 蓝图（学员侧课程浏览与学习进度）。
func RegisterRoutes(rg *gin.RouterGroup, session *security.Session, credRes middleware.CredentialResolver, svc *Service) {
	h := newHandler(svc)

	// 证件作用域（ADR-0047 §4）：显式 credential_id 优先，学员缺省用服务端当前证件。
	// **必须挂在本蓝图自己的 group 上**：挂在共享的 /api group 会隐式作用于其后注册的所有蓝图，
	// 覆盖范围由注册顺序决定（还会给它们各加一次证件查询）。
	g := rg.Group("", middleware.CredentialScoped(credRes))

	// 公开访问
	g.GET("/courses", h.ListCourses)
	rg.GET("/courses/:course_id", h.GetPublicCourseDetail)
	rg.GET("/catalog/courses", h.ListPublicCourses)
	// 独立公开网校读面（#2753 节点 B）：注册在 handler_public_school.go，
	// 判据比既有公开面更严（分类必须已启用且映射到有效证件），且挂 rg 而非 g ——
	// 账号的当前证件不参与公开找课。
	registerPublicSchoolRoutes(rg, h)

	// 需要登录
	auth := g.Group("", middleware.JWTAuth(session))
	auth.GET("/course/:course_id", h.GetCourseDetail)
	auth.GET("/course/:course_id/chapter/:chapter_id", h.GetChapterDetail)
	// 章节幻灯片：与章节详情**同一鉴权面**（#1132 复审）。此前它挂在公开组 ⇒ 任意章节 id 可无凭证
	// 拉取 slides（含未发布 / 未挂载课程的章节）；消费方只有 Web 章节页的 PptViewer，走已鉴权请求层。
	auth.GET("/chapter/:chapter_id/slides", h.GetChapterSlides)
	auth.POST("/chapter/:chapter_id/slides/regenerate", h.RegenerateChapterSlides)
	auth.POST("/course/:course_id/progress", h.UpdateStudyProgress)
	// 浏览课程上报（#2065）：任务中心「浏览 3 门课程」的事实入口。
	// 挂在已登录组而不是详情 GET 里：`/courses` 与详情都是带主体的读面，但「记录一次浏览」
	// 是一次写，写要有自己的端点与自己的幂等语义（重复进入 → recorded=false）。
	auth.POST("/course/:course_id/browse", h.RecordCourseBrowse)
}

// @Summary 公开一级分类课程目录
// @Tags 学员端-课程
// @Produce json
// @Param category_id query int false "一级分类ID"
// @Param filter query string false "热门或精品分类 hot|featured|all"
// @Param page query int false "页码"
// @Param page_size query int false "每页条数"
// @Success 200 {object} response.R{data=PublicCoursePageDTO} "success"
// @Failure 400 {object} response.R "分类ID无效"
// @Router /catalog/courses [get]
func (h *handler) ListPublicCourses(c *gin.Context) {
	httpx.Endpoint[publicCourseListRequest, PublicCoursePageDTO]{
		Parse: func(c *gin.Context) (*publicCourseListRequest, error) {
			categoryID := httpx.QueryIDPtr(c, "category_id")
			if _, provided := c.GetQuery("category_id"); provided && categoryID == nil {
				return nil, httpx.BadRequest("分类ID无效")
			}
			filter := c.Query("filter")
			if filter != "" && filter != "hot" && filter != "featured" && filter != "all" {
				return nil, httpx.BadRequest("filter 仅支持 hot|featured|all")
			}
			return &publicCourseListRequest{
				page: httpx.QueryIntDefault(c, "page", 1), pageSize: httpx.QueryIntDefault(c, "page_size", 12),
				categoryID: categoryID, filter: filter,
			}, nil
		},
		Invoke: func(ctx context.Context, req *publicCourseListRequest) (*PublicCoursePageDTO, error) {
			return h.svc.ListPublicCourses(ctx, *req)
		},
	}.Handle(c)
}

// @Summary 公开课程详情与已发布章节目录
// @Tags 学员端-课程
// @Produce json
// @Param course_id path int true "课程ID"
// @Success 200 {object} response.R{data=PublicCourseDetailDTO} "success"
// @Failure 400 {object} response.R "课程ID无效"
// @Failure 404 {object} response.R "课程不存在"
// @Router /courses/{course_id} [get]
func (h *handler) GetPublicCourseDetail(c *gin.Context) {
	httpx.Endpoint[int, PublicCourseDetailDTO]{
		Parse: func(c *gin.Context) (*int, error) {
			id, err := httpx.PathInt(c, "course_id", "课程ID无效")
			return &id, err
		},
		Invoke: func(ctx context.Context, id *int) (*PublicCourseDetailDTO, error) {
			return h.svc.GetPublicCourseDetail(ctx, *id)
		},
	}.WithSentinelsMsg(http.StatusNotFound, "课程不存在", model.ErrCourseNotFound).Handle(c)
}

// unreadableFaces404 是「一份内容读不到」背后的**四件事实**在呈现层的登记面
// （ADR-0064 决策 1）：底下每件各有载体与自己的名字，五个消费端点显式把它们统一答 404，
// 保持 ADR-0062 决策 3 的「不泄漏是哪一态」。
//
// 统一的**那句文案不在这里**：它由各端点经 WithSentinelsMsg 自己给出（课程面说「课程不存在」，
// 章节面说「章节不存在」）。写进哨兵的 Error() 就是让「被哪个端点消费」决定「它叫什么」，
// 那是把呈现决定沉到判据层——本波立的不变式管的正是这一格。
//
// 与旧形状的区别不是码，而是旧的是「端点只有一格错误面，所以只能统一」，
// 这里是「在 service 层分好档之后**选择**统一」。移动端 #1268 若要区分
// 「未解锁 / 加载失败」，今后从这里删掉一行映射即可打开，不必回 service 层重做错误语义。
//
// **不得夹在 swagger 注解块与它的函数声明之间**：本 var 一度插在 ListCourses 的
// @Router 与 func 之间，swag 于是把注解块挂给了这个 var ⇒ /courses 整条路由从
// swagger.json 消失（CI 的 codegen_test 判红，本地只跑 api/service 三个包看不见）。
var unreadableFaces404 = []error{
	ErrCourseNotVisible,     // 不在平台上：未发布 / 未挂载
	ErrCourseLocked,         // 在平台上、可见，但这个人没兑换
	model.ErrCourseNotFound, // 课程行真不存在
	ErrChapterNotFound,      // 章节行真不存在
}

// ListCourses 课程列表
// @Summary 课程列表
// @Description 公开访问，支持按专业方向 specialty_id / 等级 level_id / 目标证件 credential_id / 热门精品 filter=hot|featured|all 过滤，分页返回
// @Tags 学员端-课程
// @Accept json
// @Produce json
// @Param page query int false "页码" default(1)
// @Param page_size query int false "每页条数" default(12)
// @Param specialty_id query int false "专业方向ID"
// @Param level_id query int false "等级ID"
// @Param credential_id query int false "目标证件ID"
// @Param filter query string false "热门/精品筛选 hot|featured|all" default(all)
// @Param paid query string false "免费/付费筛选 true|false（true 付费：积分兑换价 > 0；false 免费：为空或 0）；省略不过滤"
// @Param keyword query string false "关键词（命中课程名称或简介）；省略不过滤"
// @Success 200 {object} response.R{data=CoursePageResult} "success"
// @Failure 400 {object} response.R "参数错误"
// @Router /courses [get]
func (h *handler) ListCourses(c *gin.Context) {
	httpx.Endpoint[courseListReq, CoursePageResult]{
		Parse: func(c *gin.Context) (*courseListReq, error) {
			f := c.Query("filter")
			if f != "" && f != "hot" && f != "featured" && f != "all" {
				return nil, httpx.BadRequest("filter 仅支持 hot|featured|all")
			}
			if f == "" {
				f = "all"
			}
			paid, err := parsePaidFilter(c.Query("paid"))
			if err != nil {
				return nil, err
			}
			return &courseListReq{
				Page:         httpx.QueryIntDefault(c, "page", 1),
				PageSize:     httpx.QueryIntDefault(c, "page_size", 12),
				Keyword:      c.Query("keyword"),
				CredentialID: middleware.CredentialIDPtr(c),
				SpecialtyID:  httpx.QueryIDPtr(c, "specialty_id"),
				LevelID:      httpx.QueryIDPtr(c, "level_id"),
				Filter:       f,
				Paid:         paid,
			}, nil
		},
		Invoke: func(ctx context.Context, req *courseListReq) (*CoursePageResult, error) {
			result, err := h.svc.GetCourses(req.Page, req.PageSize, req.Keyword, req.CredentialID, req.SpecialtyID, req.LevelID, req.Filter, req.Paid)
			if err != nil {
				return nil, err
			}
			return &result, nil
		},
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).Handle(c)
}

// GetChapterSlides 章节幻灯片
// @Summary 章节幻灯片
// @Description 需登录，返回章节 PPT 转图片后的 slides（#1132 复审：此前为公开访问）
// @Tags 学员端-课程
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param chapter_id path int true "章节ID"
// @Success 200 {object} response.R{data=ChapterSlidesDTO} "success"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "章节不存在"
// @Failure 500 {object} response.R "服务端内部错误（含可见性/存在性查询读不动；不外发驱动原文）"
// @Router /chapter/{chapter_id}/slides [get]
func (h *handler) GetChapterSlides(c *gin.Context) {
	httpx.Endpoint[chapterSlidesReq, ChapterSlidesDTO]{
		Parse: func(c *gin.Context) (*chapterSlidesReq, error) {
			id, err := httpx.PathInt(c, "chapter_id", "章节ID无效")
			if err != nil {
				return nil, err
			}
			uid, _ := c.Get(string(middleware.CtxUserID))
			studentID, _ := uid.(int)
			return &chapterSlidesReq{ChapterID: id, StudentID: studentID}, nil
		},
		Invoke: func(ctx context.Context, req *chapterSlidesReq) (*ChapterSlidesDTO, error) {
			return h.svc.GetChapterSlides(req.ChapterID, req.StudentID)
		},
		// 四条「读不到」的事实统一答 404 + 本节的外显文案（呈现层显式决定，见 unreadableFaces404）；
		// 默认面 500 ⇒ 真故障不再像旧形状 WithSuccess(ok, 404) 那样被答成「这个章节不存在」。
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinelsMsg(http.StatusNotFound, "章节不存在", unreadableFaces404...).Handle(c)
}

// GetCourseDetail 课程详情
// @Summary 课程详情（含学习进度）
// @Description 需登录，返回课程信息 + 章节 + 学员维度进度/是否已选/完成章节/最后位置（ADR-0017）；未登录时 last_* 为空。可见性（ADR-0058）：未发布 / 未挂载课程按「不存在」返回。章节正文按权益空化（ADR-0062 决策 3）：未解锁章节的 content 为空串，标题/序号等元信息照发
// @Tags 学员端-课程
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param course_id path int true "课程ID"
// @Success 200 {object} response.R{data=CourseDetailDTO} "success"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "课程不存在"
// @Failure 500 {object} response.R "服务端内部错误（含可见性/存在性查询读不动；不外发驱动原文）"
// @Router /course/{course_id} [get]
func (h *handler) GetCourseDetail(c *gin.Context) {
	httpx.Endpoint[courseDetailReq, CourseDetailDTO]{
		Parse: func(c *gin.Context) (*courseDetailReq, error) {
			uid, _ := c.Get(string(middleware.CtxUserID))
			studentID, _ := uid.(int)
			id, err := httpx.PathInt(c, "course_id", "课程ID无效")
			if err != nil {
				return nil, err
			}
			return &courseDetailReq{CourseID: id, StudentID: studentID}, nil
		},
		Invoke: func(ctx context.Context, req *courseDetailReq) (*CourseDetailDTO, error) {
			return h.svc.GetCourseDetail(req.CourseID, req.StudentID)
		},
		// 详情是发现面：只判可见性（未发布 / 未挂载按「不存在」返回，ADR-0058），
		// 权益不改状态码、只在 service 层空化章节正文（ADR-0062 决策 3），
		// 故这里可达的只有「课程不存在」那一件；四件一起登记是因为它们共享同一张呈现表，
		// 未兑换若在别处冒出来，也不会被默认面答成 500。
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinelsMsg(http.StatusNotFound, "课程不存在", unreadableFaces404...).Handle(c)
}

// RecordCourseBrowse 上报浏览课程
// @Summary 上报浏览课程
// @Description 学员点开课程详情即上报（#2065）：一天一门课只记一笔，重复进入返回 recorded=false（幂等，不是错误）。可见性（ADR-0058）与详情同一谓词：未发布 / 未挂载按「不存在」返回
// @Tags 学员端-课程
// @Produce json
// @Security BearerAuth
// @Param course_id path int true "课程ID"
// @Success 200 {object} response.R{data=course.CourseBrowseResult} "已记录（recorded=false 表示当日已记过）"
// @Failure 400 {object} response.R "课程ID无效"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "课程不存在"
// @Failure 500 {object} response.R "服务端内部错误（含可见性查询读不动）"
// @Router /course/{course_id}/browse [post]
func (h *handler) RecordCourseBrowse(c *gin.Context) {
	httpx.Endpoint[courseDetailReq, CourseBrowseResult]{
		Parse: func(c *gin.Context) (*courseDetailReq, error) {
			id, err := httpx.PathInt(c, "course_id", "课程ID无效")
			if err != nil {
				return nil, err
			}
			uid, _ := c.Get(string(middleware.CtxUserID))
			studentID, _ := uid.(int)
			return &courseDetailReq{CourseID: id, StudentID: studentID}, nil
		},
		Invoke: func(ctx context.Context, req *courseDetailReq) (*CourseBrowseResult, error) {
			return h.svc.RecordCourseView(req.StudentID, req.CourseID)
		},
	}.WithSuccess(httpx.OkMsg("已记录"), http.StatusInternalServerError).
		WithSentinelsMsg(http.StatusNotFound, "课程不存在", unreadableFaces404...).Handle(c)
}

// GetChapterDetail 章节详情
// @Summary 章节详情
// @Description 需登录，返回章节详情 + 相邻章节 + 学习状态。可见性（ADR-0058）：章节跟随所属课程，未发布 / 未挂载一律按「不存在」返回
// @Tags 学员端-课程
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param course_id path int true "课程ID"
// @Param chapter_id path int true "章节ID"
// @Success 200 {object} response.R{data=ChapterDetailDTO} "success"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "章节不存在"
// @Failure 500 {object} response.R "服务端内部错误（含可见性/存在性查询读不动；不外发驱动原文）"
// @Router /course/{course_id}/chapter/{chapter_id} [get]
func (h *handler) GetChapterDetail(c *gin.Context) {
	httpx.Endpoint[chapterDetailReq, ChapterDetailDTO]{
		Parse: func(c *gin.Context) (*chapterDetailReq, error) {
			uid, _ := c.Get(string(middleware.CtxUserID))
			studentID, _ := uid.(int)
			courseID, err := httpx.PathInt(c, "course_id", "课程ID无效")
			if err != nil {
				return nil, err
			}
			chapterID, err := httpx.PathInt(c, "chapter_id", "章节ID无效")
			if err != nil {
				return nil, err
			}
			return &chapterDetailReq{CourseID: courseID, ChapterID: chapterID, StudentID: studentID}, nil
		},
		Invoke: func(ctx context.Context, req *chapterDetailReq) (*ChapterDetailDTO, error) {
			return h.svc.GetChapterDetail(req.CourseID, req.ChapterID, req.StudentID)
		},
		// 四条「读不到」的事实统一答 404 + 本节的外显文案（呈现层显式决定，见 unreadableFaces404）。
		// 「章节不属于该课程」是输入冲突（路径里两个 id 互相矛盾），具名后归位 400。
	}.WithSuccess(httpx.OkMsg("success"), http.StatusInternalServerError).
		WithSentinel(ErrChapterNotInCourse, http.StatusBadRequest).
		WithSentinelsMsg(http.StatusNotFound, "章节不存在", unreadableFaces404...).Handle(c)
}

// RegenerateChapterSlides 重新生成幻灯片
// @Summary 重新生成幻灯片
// @Description 需登录，触发章节 PPT 重新转 slides（异步）
// @Tags 学员端-课程
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param chapter_id path int true "章节ID"
// @Success 200 {object} response.R{data=ChapterSlidesDTO} "success"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "章节不存在（未发布 / 未挂载 / 未兑换也按这一句答，不泄漏是哪一态）"
// @Failure 500 {object} response.R "服务器内部错误（该章节没有 PPT、转图失败、权益查询查不动）"
// @Router /chapter/{chapter_id}/slides/regenerate [post]
func (h *handler) RegenerateChapterSlides(c *gin.Context) {
	httpx.Endpoint[chapterSlidesReq, ChapterSlidesDTO]{
		Parse: func(c *gin.Context) (*chapterSlidesReq, error) {
			id, err := httpx.PathInt(c, "chapter_id", "章节ID无效")
			if err != nil {
				return nil, err
			}
			uid, _ := c.Get(string(middleware.CtxUserID))
			studentID, _ := uid.(int)
			return &chapterSlidesReq{ChapterID: id, StudentID: studentID}, nil
		},
		Invoke: func(ctx context.Context, req *chapterSlidesReq) (*ChapterSlidesDTO, error) {
			return h.svc.RegenerateChapterSlides(req.ChapterID, req.StudentID)
		},
		// 只有「被可读性判据拦下」（未发布 / 未挂载 / 未兑换）才是「不存在」；下游失败
		// （该章节没有 PPT、PPT 转图失败）与权益查询查不动一律 500。
		// 旧形状 WithSuccess(ok, 404) 把门禁与下游故障压成同一个 404 ⇒ 门禁从外部不可分辨、
		// 无测可建（ADR-0062 复核登记 #4），并把 DB 故障答成「这个章节不存在」。
		ErrStatus: httpx.ErrStatusAll(http.StatusInternalServerError),
		Render: func(c *gin.Context, _ *chapterSlidesReq, resp *ChapterSlidesDTO) {
			response.SuccessWithMsg(c, "幻灯片重新生成成功", resp)
		},
	}.WithSentinelsMsg(http.StatusNotFound, "章节不存在", unreadableFaces404...).Handle(c)
}

// UpdateStudyProgress 更新学习进度
// @Summary 上报学习进度
// @Description 需登录，上报章节学习时长/播放位置/完成态（ADR-0017）；body 支持 chapter_id/duration/duration_seconds/video_position/completed
// @Tags 学员端-课程
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param course_id path int true "课程ID"
// @Param body body object true "进度" example({"chapter_id":1,"duration_seconds":120,"video_position":60,"completed":false})
// @Success 200 {object} response.R{data=StudyProgressDTO} "success"
// @Failure 400 {object} response.R "参数错误"
// @Failure 401 {object} response.R "未认证"
// @Failure 404 {object} response.R "课程不存在（未发布 / 未挂载 / 未兑换也按这一句答）"
// @Failure 500 {object} response.R "更新进度失败（写库故障等真故障；5xx 一律不外发下游原文）"
// @Router /course/{course_id}/progress [post]
func (h *handler) UpdateStudyProgress(c *gin.Context) {
	httpx.Endpoint[studyProgressReq, StudyProgressDTO]{
		Parse: func(c *gin.Context) (*studyProgressReq, error) {
			uid, _ := c.Get(string(middleware.CtxUserID))
			studentID, _ := uid.(int)
			courseID, err := httpx.PathInt(c, "course_id", "课程ID无效")
			if err != nil {
				return nil, err
			}
			var body struct {
				ChapterID       *int `json:"chapter_id"`
				Duration        int  `json:"duration"`
				DurationSeconds int  `json:"duration_seconds"`
				VideoPosition   *int `json:"video_position"`
				Completed       bool `json:"completed"`
			}
			if err := c.ShouldBindJSON(&body); err != nil {
				return nil, httpx.BadRequest("请求参数错误")
			}
			if body.Duration < 0 || body.DurationSeconds < 0 {
				return nil, httpx.BadRequest("学习时长不能为负数")
			}
			if body.VideoPosition != nil && *body.VideoPosition < 0 {
				return nil, httpx.BadRequest("播放位置不能为负数")
			}
			chapterID := 0
			if body.ChapterID != nil {
				chapterID = *body.ChapterID
			}
			return &studyProgressReq{StudentID: studentID, CourseID: courseID, Input: StudyProgressInput{
				ChapterID:     chapterID,
				Duration:      body.Duration,
				DurationSecs:  body.DurationSeconds,
				VideoPosition: body.VideoPosition,
				Completed:     body.Completed,
			}}, nil
		},
		Invoke: func(ctx context.Context, req *studyProgressReq) (*StudyProgressDTO, error) {
			return h.svc.UpdateStudyProgress(req.StudentID, req.CourseID, req.Input)
		},
		// 不可读（未发布 / 未挂载 / 未兑换）按 404，与另外三条内容路径同判（ADR-0062 决策 3）；
		// 其余错误落 500，前缀「更新进度失败」保留、错误原文不再外发（ADR-0064 决策 9）。
		ErrStatus: httpx.ErrStatusAllPrefix(http.StatusInternalServerError, "更新进度失败: "),
		Render: func(c *gin.Context, _ *studyProgressReq, resp *StudyProgressDTO) {
			response.SuccessWithMsg(c, "学习进度更新成功", resp)
		},
	}.WithSentinelsMsg(http.StatusNotFound, "课程不存在", unreadableFaces404...).Handle(c)
}

// chapterSlidesReq 章节幻灯片请求（chapter_id）。
type chapterSlidesReq struct {
	ChapterID int
	StudentID int
}

// courseDetailReq 课程详情请求（course_id + studentID）。
type courseDetailReq struct {
	CourseID  int
	StudentID int
}

// chapterDetailReq 章节详情请求（course_id + chapter_id + studentID）。
type chapterDetailReq struct {
	CourseID  int
	ChapterID int
	StudentID int
}

// studyProgressReq 学习进度请求（上报参数经 StudyProgressInput 承载，ADR-0017）。
type studyProgressReq struct {
	StudentID int
	CourseID  int
	Input     StudyProgressInput
}

// courseListReq 学员端课程列表查询参数。
type courseListReq struct {
	Page         int
	PageSize     int
	Keyword      string
	CredentialID *int
	SpecialtyID  *int
	LevelID      *int
	Filter       string
	Paid         *bool
}

// parsePaidFilter 把 paid 查询串转成 CourseListOptions.Paid（语义见该字段）；其余取值一律 400。
func parsePaidFilter(raw string) (*bool, error) {
	switch raw {
	case "":
		return nil, nil
	case "true":
		v := true
		return &v, nil
	case "false":
		v := false
		return &v, nil
	default:
		return nil, httpx.BadRequest("paid 仅支持 true|false")
	}
}
