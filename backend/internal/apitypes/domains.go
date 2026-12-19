// Package apitypes 前端契约类型的窄域 codegen（ADR-0019 专项第一步 / spec #940 片五③；
// 按域解冻的执行口径见 ADR-0048）。
//
// 与 ADR-0030 / ADR-0047 §1 / §5 的三条生成管道同构（声明表 → 渲染 → 生成物 → 字节级同步契约）：
// 输入是 swagger 产物（由注解经 make swagger 生成，CI 有新鲜度锁），
// 输出是 frontend/src/api/generated/<domain>.ts。
//
// 范围纪律：只做**声明表里登记的域**（ADR-0048 决策 2：Web 消费面 + 域内完整）。
//
// 刻意不登记的四条探活（issue #1417 的书面豁免）：GET /api、GET /api/health、
// GET /api/health/live（注册路径；在本表的 swagger 口径下分别写作 /、/health、/health/live）
// 与 GET /valuation/health，四条均**已进 swagger**（前三条在 internal/api/system.go 的具名
// handler，第四条在 valuation/handler/health.go 的 Check），但**不进本表**——
// 它们是部署侧与容器编排的探针，无任何 Web 消费方；且响应是裸体（非 {code,message,data} 信封），
// 没有 data 类型可生成，硬塞要么新建一个「基础设施域」（ADR-0048 决策 7 的分片顺序里没有它），
// 要么往既有业务域里挂进不属于它的路由。将来前端真要消费它们时，再按销账式补登记。
// 对照：POST /tutor/upload-image 同样是裸信封（Vditor 约定），但它**登记**——因为 Web 真在消费
// （frontend/src/pages/tutor/TutorChapterEdit.vue 把它作为 Vditor 的上传 URL 直连），
// 判据是「有无消费方」而不是「是否信封」；NoData 的用法与 master 上
// /admin/featured-content/upload-image 同一形状的先例一致。
package apitypes

// Endpoint 生成物头部列出的端点。
//
// 两个用途：一是写给生成物的读者看（这些类型从哪来），二是被 TestDomainEndpointsDeclareData
// 当作「本域注解完整性」的断言表 —— NoData 为真表示该端点**有意**没有返回载荷
// （注解显式为 response.R，浏览器只拿 errcode/errmsg），未登记又缺 data 指认的端点直接判红。
type Endpoint struct {
	Method string
	Path   string
	NoData bool
}

// Domain 一个域的生成声明。
//
// Roots 是该域消费的根类型（swagger definitions 里的键，如 core.CheckInResult）：
// 渲染时取它们的**传递闭包**（引用到的类型一并生成），故新增嵌套类型不必改声明表。
// 只增不改：域内新增端点/字段由注解层驱动，声明表只在「新增一个域」时动。
type Domain struct {
	// Name 生成物文件名（frontend/src/api/generated/<Name>.ts）。
	Name string
	// Title 生成物头部的一句话说明。
	Title string
	// Roots 根类型（Go 类型名，带 swagger definitions 的包前缀）。
	Roots []string
	// Endpoints 该域端点，仅用于生成物头部注释。
	Endpoints []Endpoint
}

// Domains 声明表。顺序 = ADR-0048 决策 7 的分片顺序，也是生成物的输出顺序。
// 域内完整性（决策 2）体现在 Roots/Endpoints 覆盖该域**全部** Web 消费端点，
// 而不是只挑「注解已就绪」的那几个。
var Domains = []Domain{
	{
		Name:  "checkin",
		Title: "每日打卡（/api/check-in/*，ADR-0028 独立蓝图）",
		Roots: []string{
			"checkin.CheckInResult",
			"checkin.CheckInCalendarResult",
			"checkin.CheckInRankResult",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/check-in"},
			{Method: "GET", Path: "/check-in/calendar"},
			{Method: "GET", Path: "/check-in/rank"},
		},
	},

	{
		Name:  "contribution",
		Title: "投稿与审核（/api/contributions/*、/api/admin/contributions/*，含举报队列）",
		Roots: []string{
			"contribution.ContributionFileDTO",
			"contribution.ContributionItemDTO",
			"contribution.ContributionPageResult",
			"contribution.ContributionReportPageResult",
			"contribution.DownloadResult",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/contributions/upload-file"},
			{Method: "POST", Path: "/contributions"},
			{Method: "GET", Path: "/contributions"},
			{Method: "GET", Path: "/contributions/mine"},
			{Method: "GET", Path: "/contributions/{id}"},
			{Method: "POST", Path: "/contributions/{id}/download"},
			{Method: "DELETE", Path: "/contributions/{id}", NoData: true},
			{Method: "POST", Path: "/contributions/{id}/report", NoData: true},
			{Method: "GET", Path: "/admin/contributions/pending"},
			{Method: "POST", Path: "/admin/contributions/{id}/approve"},
			{Method: "POST", Path: "/admin/contributions/{id}/reject"},
			{Method: "POST", Path: "/admin/contributions/{id}/archive"},
			{Method: "GET", Path: "/admin/contributions/reports"},
			{Method: "POST", Path: "/admin/contributions/reports/{id}/handle", NoData: true},
		},
	},

	{
		Name:  "practiceMode",
		Title: "题库练习模式（/api/practice-mode/*：随机 / 标签 / 顺序 / 进度 / 判定 / 统计 / 历史）",
		Roots: []string{
			"practicemode.PracticeStartResultDTO",
			"practicemode.CategoryPracticeStartDTO",
			"practicemode.ProgressResultDTO",
			"practicemode.ProgressSaveResultDTO",
			"practicemode.SubmitResultDTO",
			"practicemode.PracticePracticeStatsDTO",
			"practicemode.PracticeStatsDTO",
			"practicemode.HistoryResultDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/practice-mode/free"},
			{Method: "POST", Path: "/practice-mode/attempts"},
			{Method: "POST", Path: "/practice-mode/attempts/answer"},
			{Method: "GET", Path: "/practice-mode/tag"},
			{Method: "GET", Path: "/practice-mode/sequential"},
			{Method: "GET", Path: "/practice-mode/sequential-progress"},
			{Method: "POST", Path: "/practice-mode/progress"},
			{Method: "GET", Path: "/practice-mode/progress"},
			{Method: "POST", Path: "/practice-mode/submit"},
			{Method: "GET", Path: "/practice-mode/practice-stats"},
			{Method: "GET", Path: "/practice-mode/stats"},
			{Method: "GET", Path: "/practice-mode/history"},
		},
	},

	{
		Name:  "mockExam",
		Title: "模拟考试（/api/mock-exam/*，含真题卷整卷复用链路）",
		Roots: []string{
			"mockexam.MockExamStartDTO",
			"mockexam.MockExamResumeDTO",
			"mockexam.MockExamSubmitDTO",
			"mockexam.MockExamResultDTO",
			"mockexam.MockExamHistoryDTO",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/mock-exam/start"},
			{Method: "POST", Path: "/mock-exam/category-start"},
			{Method: "POST", Path: "/mock-exam/{mock_exam_id}/save", NoData: true},
			{Method: "GET", Path: "/mock-exam/{mock_exam_id}/resume"},
			{Method: "POST", Path: "/mock-exam/{mock_exam_id}/submit"},
			{Method: "GET", Path: "/mock-exam/{mock_exam_id}/result"},
			{Method: "GET", Path: "/mock-exam/history"},
			{Method: "GET", Path: "/mock-exam/in-progress"},
		},
	},

	{
		Name:  "auth",
		Title: "认证与账号（/api/auth/*、/api/captcha：登录 / 双令牌 / 资料 / 验证码 / 微信）",
		Roots: []string{
			"auth.LoginResult",
			"auth.ProfileDTO",
			"auth.ProfileChangeRequestDTO",
			"auth.RefreshResultDTO",
			"auth.WxLoginResult",
			"auth.WechatQRCodeInfoDTO",
			"auth.GenerateCaptchaDTO",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/auth/login"},
			{Method: "POST", Path: "/auth/admin-login"},
			{Method: "POST", Path: "/auth/tutor-login"},
			{Method: "POST", Path: "/auth/recruiter-login"},
			{Method: "POST", Path: "/auth/logout", NoData: true},
			{Method: "POST", Path: "/auth/refresh"},
			{Method: "GET", Path: "/auth/me"},
			{Method: "PUT", Path: "/auth/profile"},
			{Method: "DELETE", Path: "/auth/account", NoData: true},
			{Method: "POST", Path: "/auth/avatar"},
			{Method: "POST", Path: "/auth/email/send-code", NoData: true},
			{Method: "POST", Path: "/auth/phone/send-code", NoData: true},
			{Method: "POST", Path: "/auth/email/register"},
			{Method: "POST", Path: "/auth/phone/register"},
			{Method: "POST", Path: "/auth/email/login"},
			{Method: "POST", Path: "/auth/phone/login"},
			{Method: "POST", Path: "/auth/email/reset-password", NoData: true},
			{Method: "POST", Path: "/auth/phone/reset-password", NoData: true},
			{Method: "GET", Path: "/captcha"},
			{Method: "POST", Path: "/auth/wechat/qrcode"},
			{Method: "POST", Path: "/auth/wx-login"},
			{Method: "POST", Path: "/auth/wechat/login"},
			{Method: "POST", Path: "/auth/profile/send-code", NoData: true},
			{Method: "POST", Path: "/auth/profile/email", NoData: true},
			{Method: "POST", Path: "/auth/profile/phone", NoData: true},
			{Method: "POST", Path: "/auth/profile/password", NoData: true},
			{Method: "POST", Path: "/auth/profile/password/send-code", NoData: true},
			{Method: "POST", Path: "/auth/account/send-code", NoData: true},
			{Method: "PUT", Path: "/auth/account"},
		},
	},

	{
		Name:  "forum",
		Title: "论坛（/api/forum/*、/api/admin/forum/*：帖子 / 回复 / 互动 / 举报 / 管理端）",
		Roots: []string{
			"forum.ForumTopicPageResult",
			"forum.ForumTopicDTO",
			"forum.ForumTopicDetailDTO",
			"forum.ForumReplyDTO",
			"forum.MyReplyPageResult",
			"forum.ForumReportPageResult",
			"forum.ForumImageUploadResultDTO",
			"forum.ForumLikeResultDTO",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/forum/upload-image"},
			{Method: "GET", Path: "/forum/topics"},
			{Method: "POST", Path: "/forum/topics"},
			{Method: "GET", Path: "/forum/topics/{id}"},
			{Method: "PUT", Path: "/forum/topics/{id}"},
			{Method: "POST", Path: "/forum/topics/{id}/replies"},
			{Method: "DELETE", Path: "/forum/topics/{id}", NoData: true},
			{Method: "DELETE", Path: "/forum/replies/{id}", NoData: true},
			{Method: "POST", Path: "/forum/topics/{id}/like"},
			{Method: "DELETE", Path: "/forum/topics/{id}/like"},
			{Method: "POST", Path: "/forum/topics/{id}/report", NoData: true},
			{Method: "POST", Path: "/forum/replies/{id}/report", NoData: true},
			{Method: "GET", Path: "/forum/my-topics"},
			{Method: "GET", Path: "/forum/my-replies"},
			{Method: "GET", Path: "/forum/my-liked-topics"},
			{Method: "GET", Path: "/forum/my-observed"},
			{Method: "GET", Path: "/forum/my-view-history"},
			{Method: "POST", Path: "/forum/replies/{id}/like"},
			{Method: "DELETE", Path: "/forum/replies/{id}/like"},
			{Method: "POST", Path: "/forum/topics/{id}/accept"},
			{Method: "DELETE", Path: "/forum/topics/{id}/accept"},
			{Method: "GET", Path: "/admin/forum/topics"},
			{Method: "GET", Path: "/admin/forum/topics/{id}"},
			{Method: "DELETE", Path: "/admin/forum/topics/{id}", NoData: true},
			{Method: "DELETE", Path: "/admin/forum/replies/{id}", NoData: true},
			{Method: "POST", Path: "/admin/forum/topics/{id}/featured"},
			{Method: "DELETE", Path: "/admin/forum/topics/{id}/featured"},
			{Method: "POST", Path: "/admin/forum/topics/{id}/experience"},
			{Method: "DELETE", Path: "/admin/forum/topics/{id}/experience"},
			{Method: "GET", Path: "/admin/forum/reports"},
			{Method: "PUT", Path: "/admin/forum/reports/{id}", NoData: true},
		},
	},

	{
		Name:  "notification",
		Title: "站内通知（/api/notifications/*：列表 / 未读数 / 已读标记）",
		Roots: []string{
			"notification.NotificationListPageResult",
			"notification.NotificationUnreadCountDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/notifications"},
			{Method: "GET", Path: "/notifications/unread-count"},
			{Method: "POST", Path: "/notifications/{id}/read", NoData: true},
			{Method: "POST", Path: "/notifications/read-all", NoData: true},
		},
	},

	{
		Name:  "favorite",
		Title: "收藏（/api/favorites/*：多态收藏列表 / 收藏 / 取消 / 状态查询，ADR-0018）",
		Roots: []string{
			"favorite.FavoritePageResult",
			"favorite.FavoriteDTO",
			"favorite.FavoriteCheckDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/favorites"},
			{Method: "POST", Path: "/favorites"},
			{Method: "DELETE", Path: "/favorites/{id}", NoData: true},
			{Method: "GET", Path: "/favorites/check"},
		},
	},

	{
		Name:  "wrongQuestion",
		Title: "错题本（/api/wrong-questions/*：列表 / 重做 / 移出 / 统计 / 导出）",
		Roots: []string{
			"wrongquestion.WrongQuestionPageDTO",
			"wrongquestion.WrongQuestionRemoveResultDTO",
			"wrongquestion.WrongQuestionBatchRemoveResultDTO",
			"wrongquestion.WrongQuestionStatsDTO",
			"practicemode.SubmitResultDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/wrong-questions"},
			{Method: "POST", Path: "/wrong-questions/{question_id}/redo"},
			{Method: "POST", Path: "/wrong-questions/{question_id}/remove"},
			{Method: "POST", Path: "/wrong-questions/batch-remove"},
			{Method: "GET", Path: "/wrong-questions/stats"},
			{Method: "GET", Path: "/wrong-questions/export", NoData: true},
		},
	},

	{
		Name:  "questionInteraction",
		Title: "题目互动（/api/questions/*：评论 / 笔记 / 考点标签）",
		Roots: []string{
			"questioninteraction.QuestionCommentPageResult",
			"questioninteraction.QuestionCommentDTO",
			// #2069：笔记的返回形状从 model.Note 换成显式 DTO（加 images 又不让模型的 JSONB
			// 落进响应闭包被表态锁追着要 nullability tag）。
			"note.QuestionNoteDTO",
			"model.QuestionTag",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/questions/{question_id}/comments"},
			{Method: "POST", Path: "/questions/{question_id}/comments"},
			{Method: "DELETE", Path: "/questions/comments/{comment_id}", NoData: true},
			{Method: "GET", Path: "/questions/{question_id}/note"},
			{Method: "PUT", Path: "/questions/{question_id}/note"},
			{Method: "DELETE", Path: "/questions/{question_id}/note", NoData: true},
			{Method: "GET", Path: "/questions/{question_id}/knowledge"},
		},
	},

	{
		Name:  "recruit",
		Title: "招聘者工作区（/api/recruit/me、/api/recruit/resumes*、/api/recruit/contact-requests：简历库与联系方式交换）",
		Roots: []string{
			"resume.RecruitResumeCard",
			"recruit.RecruitListResult",
			"core.ContactRequestListResult",
			"core.ContactPlainDTO",
			"recruit.RecruitMeDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/recruit/me"},
			{Method: "GET", Path: "/recruit/resumes"},
			{Method: "GET", Path: "/recruit/resumes/{id}"},
			{Method: "GET", Path: "/recruit/resumes/{id}/contact"},
			{Method: "GET", Path: "/recruit/contact-requests"},
			{Method: "POST", Path: "/recruit/contact-requests"},
			// 非统一信封：招聘者预览的打码在线简历 PDF 是 inline 二进制流（无 data，NoData 显式登记）。
			{Method: "GET", Path: "/recruit/resumes/{id}/pdf", NoData: true},
		},
	},

	{
		Name:  "job",
		Title: "职位与投递（/api/recruit/jobs*、/api/jobs*、/api/resume/applications*、/api/recruit/applications*、/api/admin/jobs* 巡检与举报治理）",
		Roots: []string{
			"job.JobPostingDTO",
			"job.JobListResult",
			"job.ApplicationDTO",
			"job.ApplicationListResult",
			"job.RecruiterApplicationListResult",
			"job.ReportDTO",
			"job.ReportListResult",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/recruit/jobs"},
			{Method: "PUT", Path: "/recruit/jobs/{id}"},
			{Method: "POST", Path: "/recruit/jobs/{id}/toggle-status"},
			{Method: "GET", Path: "/recruit/jobs"},
			{Method: "GET", Path: "/recruit/jobs/{id}"},
			{Method: "GET", Path: "/jobs"},
			{Method: "GET", Path: "/jobs/{id}"},
			{Method: "POST", Path: "/jobs/{id}/apply"},
			{Method: "POST", Path: "/jobs/{id}/report"},
			{Method: "GET", Path: "/resume/applications"},
			{Method: "POST", Path: "/resume/applications/{id}/withdraw"},
			{Method: "GET", Path: "/recruit/jobs/{id}/applications"},
			{Method: "GET", Path: "/recruit/applications/{id}"},
			{Method: "POST", Path: "/recruit/applications/{id}/reject"},
			// 管理端巡检面（#1100：此前注解未指认 data、也不在任何域声明表；
			// frontend/src/api/inspection.ts 的 4 个巡检端点即这四条，handler 在 internal/job/handler_report.go）。
			{Method: "GET", Path: "/admin/jobs"},
			{Method: "GET", Path: "/admin/job-reports"},
			{Method: "POST", Path: "/admin/jobs/{id}/force-offline"},
			{Method: "POST", Path: "/admin/job-reports/{id}/handle"},
		},
	},

	{
		Name:  "resume",
		Title: "学员简历卡（/api/resume/*：简历 CRUD / 可见性 / PDF 与工作照附件 / 查看留痕 / 收到的联系方式申请）",
		Roots: []string{
			"resume.JobCardDTO",
			"core.ContactRequestListResult",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/resume"},
			{Method: "PUT", Path: "/resume"},
			{Method: "PUT", Path: "/resume/visibility"},
			{Method: "POST", Path: "/resume/pdf"},
			// 有意无载荷：响应 data 是空对象（response.SuccessWithMsg(c, "附件已删除", gin.H{})），
			// 前端不消费任何字段（片二口径的「handler 手工拼响应体」；本片只补注解，不动构造）。
			{Method: "DELETE", Path: "/resume/pdf", NoData: true},
			{Method: "POST", Path: "/resume/image"},
			{Method: "GET", Path: "/resume/view-stats"},
			{Method: "GET", Path: "/resume/contact-requests"},
			{Method: "POST", Path: "/resume/contact-requests/{id}/approve"},
			{Method: "POST", Path: "/resume/contact-requests/{id}/reject"},
			{Method: "POST", Path: "/resume/contact-requests/{id}/revoke"},
			// 非统一信封：学员预览自己的在线简历 PDF 是 inline 二进制流（无 data，NoData 显式登记）。
			{Method: "GET", Path: "/resume/pdf", NoData: true},
		},
	},

	{
		Name:  "questionBank",
		Title: "题库管理（/api/question-bank/*：题目 CRUD / 批量发布驳回导入 / 统计 / 图片上传）",
		Roots: []string{
			"questionbank.QuestionBankStatsDTO",
			"questionbank.QuestionDTO",
			"questionbank.QuestionImageUploadDTO",
			"questionbank.QuestionImportResultDTO",
			"questionbank.QuestionPageDTO",
			"questionbank.QuestionPublishResultDTO",
			"questionbank.QuestionRejectResultDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/question-bank/questions"},
			{Method: "POST", Path: "/question-bank/questions"},
			{Method: "GET", Path: "/question-bank/questions/{question_id}"},
			{Method: "PUT", Path: "/question-bank/questions/{question_id}"},
			{Method: "DELETE", Path: "/question-bank/questions/{question_id}", NoData: true},
			{Method: "POST", Path: "/question-bank/questions/{question_id}/publish"},
			{Method: "PUT", Path: "/question-bank/questions/{question_id}/public-visibility"},
			{Method: "POST", Path: "/question-bank/questions/{question_id}/reject"},
			{Method: "POST", Path: "/question-bank/questions/{question_id}/submit"},
			{Method: "POST", Path: "/question-bank/questions/batch-publish"},
			{Method: "POST", Path: "/question-bank/questions/batch-reject"},
			{Method: "POST", Path: "/question-bank/questions/batch-import"},
			{Method: "GET", Path: "/question-bank/stats"},
			{Method: "POST", Path: "/question-bank/upload-image"},
		},
	},

	{
		Name:  "tutor",
		Title: "讲师端课程与章节（/api/tutor/*：课程列表 / 章节详情 / 文件上传删除 / 课程认领）",
		Roots: []string{
			"tutor.BatchDeleteFilesResult",
			"course.ChapterDTO",
			"course.ChapterDetailDTO",
			"course.TutorChapterDetailDTO",
			"course.ChapterFileDTO",
			"course.CoursePageResult",
			// #2596：课程认领的名单与动作回执（名单页/卡片认领直接消费）。
			"course.CourseClaimantsResult",
			"tutor.ClaimResult",
			"tutor.DeleteFileResult",
			// #2599 F1：我的讲师能力集（形状与 admin.AdminCapabilitiesDTO 一致）
			"tutor.TutorCapabilitiesDTO",
			"course.TutorCourseChaptersDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/tutor/courses"},
			{Method: "GET", Path: "/tutor/course/{course_id}/chapters"},
			{Method: "GET", Path: "/tutor/chapter/{chapter_id}"},
			{Method: "POST", Path: "/tutor/chapter/{chapter_id}/upload"},
			// 非统一信封：Vditor 约定的 {msg,code,data:{errFiles,succMap}} 裸响应（与
			// /admin/featured-content/upload-image 同一适配器），无 data 类型可指认。
			{Method: "POST", Path: "/tutor/upload-image", NoData: true},
			{Method: "PUT", Path: "/tutor/chapter/{chapter_id}"},
			{Method: "POST", Path: "/tutor/chapter/{chapter_id}/submit-review"},
			{Method: "DELETE", Path: "/tutor/file/{file_id}"},
			{Method: "POST", Path: "/tutor/files/batch-delete"},
			// #2596 B3/D1：认领 / 退出认领 / 共认名单。
			{Method: "POST", Path: "/tutor/course/{course_id}/claim"},
			{Method: "DELETE", Path: "/tutor/course/{course_id}/claim"},
			{Method: "GET", Path: "/tutor/course/{course_id}/claims"},
			// #2599 F1：我的讲师能力集（只挂登录守卫，未授权讲师也要能取到空集）。
			{Method: "GET", Path: "/tutor/me/capabilities"},
		},
	},

	{
		Name:  "tutorfile",
		Title: "导师文件库（/api/tutor/files*：分片上传四段契约 + 管理面挂接/换挂/改名，#2494/#2497）",
		Roots: []string{
			"tutorfile.InitUploadResponse",
			"tutorfile.UploadChunkResponse",
			"tutorfile.SessionStatusDTO",
			"tutorfile.FileDTO",
			"tutorfile.FileListDTO",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/tutor/files/upload"},
			{Method: "GET", Path: "/tutor/files/upload/{session_id}"},
			{Method: "PUT", Path: "/tutor/files/upload/{session_id}/chunk/{part_number}"},
			{Method: "POST", Path: "/tutor/files/upload/{session_id}/complete"},
			{Method: "POST", Path: "/tutor/files/upload/{session_id}/abort", NoData: true},
			{Method: "GET", Path: "/tutor/files"},
			{Method: "POST", Path: "/tutor/files/{file_id}/attach", NoData: true},
			{Method: "POST", Path: "/tutor/files/{file_id}/detach", NoData: true},
			{Method: "POST", Path: "/tutor/files/{file_id}/rename", NoData: true},
			{Method: "POST", Path: "/tutor/chapter/{chapter_id}/files/swap", NoData: true},
			{Method: "DELETE", Path: "/tutor/files/{file_id}", NoData: true},
		},
	},

	{
		Name:  "training",
		Title: "培训目录与字典（/api/catalog|levels|tags|positions、/api/admin 下的专业方向 / 等级 / 证书模板 / 题库标签 / 岗位字典）",
		Roots: []string{
			"training.AdminTrainingCategoryDTO",
			"training.AdminTrainingCategoryListDTO",
			"training.CatalogTreeDTO",
			"training.CertificateTemplateDict",
			"training.CertificateTemplateListDTO",
			"training.LevelDict",
			"training.LevelListDTO",
			"training.PositionDict",
			"training.PositionListDTO",
			"training.QuestionTagDict",
			"training.QuestionTagListDTO",
			"training.QuestionTagsResultDTO",
			"training.SpecialtyDict",
			"training.SpecialtyListDTO",
			"training.TrainingCategoryListDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/catalog/tree"},
			{Method: "GET", Path: "/catalog/categories"},
			{Method: "GET", Path: "/catalog/history-categories"},
			{Method: "GET", Path: "/levels"},
			{Method: "GET", Path: "/tags"},
			{Method: "GET", Path: "/positions"},
			{Method: "GET", Path: "/admin/catalog/tree"},
			{Method: "GET", Path: "/admin/catalog/categories"},
			{Method: "POST", Path: "/admin/catalog/categories"},
			{Method: "PUT", Path: "/admin/catalog/categories/{category_id}"},
			{Method: "POST", Path: "/admin/specialty"},
			{Method: "GET", Path: "/admin/specialties"},
			{Method: "PUT", Path: "/admin/specialty/{specialty_id}"},
			{Method: "PUT", Path: "/admin/specialty/{specialty_id}/sort", NoData: true},
			{Method: "DELETE", Path: "/admin/specialty/{specialty_id}", NoData: true},
			{Method: "POST", Path: "/admin/level"},
			{Method: "GET", Path: "/admin/levels"},
			{Method: "PUT", Path: "/admin/level/{level_id}"},
			{Method: "PUT", Path: "/admin/level/{level_id}/sort", NoData: true},
			{Method: "DELETE", Path: "/admin/level/{level_id}", NoData: true},
			{Method: "GET", Path: "/admin/certificate-templates"},
			{Method: "POST", Path: "/admin/certificate-template"},
			{Method: "PUT", Path: "/admin/certificate-template/{id}"},
			{Method: "DELETE", Path: "/admin/certificate-template/{id}", NoData: true},
			{Method: "GET", Path: "/admin/question-tags"},
			{Method: "POST", Path: "/admin/question-tag"},
			{Method: "PUT", Path: "/admin/question-tag/{id}"},
			{Method: "DELETE", Path: "/admin/question-tag/{id}", NoData: true},
			{Method: "PUT", Path: "/admin/question/{question_id}/tags"},
			{Method: "GET", Path: "/admin/positions"},
			{Method: "POST", Path: "/admin/position"},
			{Method: "PUT", Path: "/admin/position/{position_id}"},
			{Method: "PUT", Path: "/admin/position/{position_id}/sort", NoData: true},
			{Method: "DELETE", Path: "/admin/position/{position_id}", NoData: true},
		},
	},

	{
		Name:  "search",
		Title: "全局搜索（/api/search：type 缺省为分区聚合，指定 type 为分页结果）",
		Roots: []string{
			"search.SearchAllDTO",
			"search.SearchPageDTO",
			// #982 / ADR-0049 决策 7：零结果词（运营面）。端点指认了它，故必须进覆盖类型。
			"search.ZeroResultKeywordDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/search"},
			// #982 / ADR-0049 决策 7：零结果词运营面（响应是数组，不入 Roots —— 前端暂无消费方）。
			{Method: "GET", Path: "/admin/search-facts/zero-results"},
		},
	},

	{
		Name:  "course",
		Title: "课程与章节学习（/api/courses、/api/course/*、/api/chapter/*、/api/public-school/*）",
		Roots: []string{
			"course.ChapterDetailDTO",
			"course.ChapterSlidesDTO",
			"course.CourseBrowseResult",
			"course.CourseDetailDTO",
			"course.PublicCourseDetailDTO",
			"course.PublicCoursePageDTO",
			// #2753 独立公开网校读面：三个根类型与旧的 Public* 分家——
			// 判据更严（分类必须已启用且映射有效证件）、行形状多 course_count。
			"course.PublicSchoolCategoryListDTO",
			"course.PublicSchoolCourseDetailDTO",
			"course.PublicSchoolCoursePageDTO",
			"course.CoursePageResult",
			"course.StudyProgressDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/courses"},
			{Method: "GET", Path: "/courses/{course_id}"},
			{Method: "GET", Path: "/catalog/courses"},
			{Method: "GET", Path: "/public-school/categories"},
			{Method: "GET", Path: "/public-school/courses"},
			{Method: "GET", Path: "/public-school/courses/{course_id}"},
			{Method: "GET", Path: "/course/{course_id}"},
			{Method: "POST", Path: "/course/{course_id}/browse"},
			{Method: "POST", Path: "/course/{course_id}/progress"},
			{Method: "GET", Path: "/course/{course_id}/chapter/{chapter_id}"},
			{Method: "GET", Path: "/chapter/{chapter_id}/slides"},
			{Method: "POST", Path: "/chapter/{chapter_id}/slides/regenerate"},
		},
	},

	{
		Name:  "material",
		Title: "学习资料（/api/materials：chapter_file 聚合视图）",
		Roots: []string{
			"material.MaterialPageResult",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/materials"},
		},
	},

	{
		Name:  "realExam",
		Title: "真题套卷（/api/real-exam/*：列表 / 按卷练习 / 按卷开考 / 积分兑换）",
		Roots: []string{
			"mockexam.MockExamStartDTO",
			"practicemode.PracticeStartResultDTO",
			"practicemode.SubmitResultDTO",
			"realexam.RealExamPaperDTO",
			"points.RedeemResult",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/real-exam/papers"},
			{Method: "GET", Path: "/real-exam/papers/{paper_id}/practice"},
			{Method: "POST", Path: "/real-exam/papers/{paper_id}/practice/answer"},
			{Method: "POST", Path: "/real-exam/papers/{paper_id}/exam"},
			{Method: "POST", Path: "/real-exam/papers/{paper_id}/redeem"},
		},
	},

	{
		Name:  "student",
		Title: "学员学习中心（/api/student/*：档案 / 学习记录 / 按天统计 / 我的课程）",
		Roots: []string{
			"student.StudentCourseDetailDTO",
			"student.StudentCoursesDTO",
			"student.StudentProfileDTO",
			"student.StudyDailyStatsDTO",
			"student.StudyRecordPageResult",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/student/profile"},
			{Method: "GET", Path: "/student/records"},
			{Method: "GET", Path: "/student/study-stats"},
			{Method: "GET", Path: "/student/courses"},
			{Method: "GET", Path: "/student/courses/{course_id}"},
		},
	},

	{
		Name:  "credential",
		Title: "目标证件（/api/credentials*、/api/me/credential：公开列表 / 分组 / 管理端 CRUD / 当前证件）",
		Roots: []string{
			"training.CredentialDict",
			"training.CredentialListDTO",
			"training.CurrentCredentialDTO",
			"training.GroupedCredentialsDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/credentials"},
			{Method: "GET", Path: "/credentials/grouped"},
			{Method: "GET", Path: "/admin/credentials"},
			{Method: "POST", Path: "/admin/credential"},
			{Method: "PUT", Path: "/admin/credential/{id}"},
			{Method: "DELETE", Path: "/admin/credential/{id}", NoData: true},
			{Method: "PUT", Path: "/admin/credential/{id}/sort", NoData: true},
			{Method: "GET", Path: "/me/credential"},
			{Method: "PATCH", Path: "/me/credential"},
		},
	},

	{
		Name:  "admin",
		Title: "管理端（/api/admin/*：HRWAI 用户 / 导师 / 招聘者 / 课程 / 章节 / 统计 / AI 配置 / 资料审核 / 审计 / 数据导出）",
		// 本域根类型 = 全部 Web 消费端点的 data 指认（渲染取传递闭包：课程域类型随之重复包含，
		// 跨域共享文件不在本片范围，先例见 ADR-0048 片一「生成物按域重复包含共享类型」）。
		Roots: []string{
			"admin.HrwaiUserPageResult",
			"admin.HrwaiUserCreatedDTO",
			"admin.StatusResultDTO",
			"admin.TutorListDTO",
			"auth.TutorRegisterResultDTO",
			"admin.TutorDeletedDTO",
			// #2597 D4：讲师课程代分配（三端点共用这两个 DTO）
			"admin.TutorCourseAssignmentListDTO",
			"admin.TutorCourseAssignResult",
			// #2599 E7：讲师角色链（角色 CRUD 两型 + 讲师挂角色回讲师 DTO）
			"admin.TutorRoleDTO",
			"admin.TutorRoleListDTO",
			"auth.RecruiterListResult",
			"auth.RecruiterCreatedDTO",
			"auth.RecruiterUpdatedDTO",
			"auth.RecruiterPasswordResetResult",
			"admin.AdminStatisticsDTO",
			"admin.AdminCapabilitiesDTO",
			"admin.AdminRoleDTO",
			"admin.AdminRoleListDTO",
			"admin.AdminAccountDTO",
			"admin.AdminAccountListDTO",
			"core.GenerateContentResultDTO",
			"core.GenTaskStatus",
			"course.CoursePageResult",
			"course.CourseSortNeighbors",
			"course.AdminCourseDetailDTO",
			"course.ChapterDTO",
			"course.DeleteCourseResult",
			"course.DeleteChapterResult",
			// #2499 C9 审核队列三型（队列分页 / 在审快照 / 批量结果）
			"course.ChapterReviewQueueResult",
			"course.ChapterReviewSnapshotDTO",
			"course.BatchApproveResult",
			"course.BatchRejectResult",
			"aiassistant.AIConfigDTO",
			"aiassistant.FeatureBindingDTO",
			"auth.ProfileChangeRequestPageResult",
			"audit.AuditLogPageResult",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/admin/hrwai-users"},
			{Method: "POST", Path: "/admin/hrwai-users"},
			{Method: "PUT", Path: "/admin/hrwai-users/{id}", NoData: true},
			{Method: "PUT", Path: "/admin/hrwai-users/{id}/password", NoData: true},
			{Method: "PUT", Path: "/admin/hrwai-users/{id}/status"},
			{Method: "DELETE", Path: "/admin/hrwai-users/{id}", NoData: true},
			{Method: "GET", Path: "/admin/tutors"},
			{Method: "POST", Path: "/admin/tutor"},
			{Method: "DELETE", Path: "/admin/tutor/{tutor_id}"},
			{Method: "PUT", Path: "/admin/tutor/{tutor_id}/password", NoData: true},
			{Method: "PUT", Path: "/admin/tutor/{tutor_id}/status"},
			// #2597 D4：讲师课程代分配（抽屉的三端点，均挂 tutor.manage）
			{Method: "GET", Path: "/admin/tutor/{tutor_id}/courses"},
			{Method: "POST", Path: "/admin/tutor/{tutor_id}/courses"},
			{Method: "DELETE", Path: "/admin/tutor/{tutor_id}/courses"},
			// #2599 E7：讲师角色链（角色 CRUD + 讲师挂角色，均挂 tutor.manage）
			{Method: "GET", Path: "/admin/tutor-roles"},
			{Method: "POST", Path: "/admin/tutor-roles"},
			{Method: "PUT", Path: "/admin/tutor-roles/{role_id}"},
			{Method: "DELETE", Path: "/admin/tutor-roles/{role_id}", NoData: true},
			{Method: "PUT", Path: "/admin/tutor/{tutor_id}/role"}, {Method: "GET", Path: "/admin/recruiters"},
			{Method: "POST", Path: "/admin/recruiters"},
			{Method: "PUT", Path: "/admin/recruiters/{id}/status"},
			{Method: "PUT", Path: "/admin/recruiters/{id}"},
			{Method: "PUT", Path: "/admin/recruiters/{id}/password"},
			{Method: "GET", Path: "/admin/statistics"},
			{Method: "GET", Path: "/admin/me/capabilities"},
			{Method: "GET", Path: "/admin/roles"},
			{Method: "POST", Path: "/admin/roles"},
			{Method: "PUT", Path: "/admin/roles/{role_id}"},
			{Method: "DELETE", Path: "/admin/roles/{role_id}", NoData: true},
			{Method: "GET", Path: "/admin/accounts"},
			{Method: "POST", Path: "/admin/accounts"},
			{Method: "PUT", Path: "/admin/accounts/{admin_id}/role"},
			{Method: "PUT", Path: "/admin/accounts/{admin_id}/password", NoData: true},
			{Method: "DELETE", Path: "/admin/accounts/{admin_id}", NoData: true},
			{Method: "POST", Path: "/admin/course/generate-content"},
			{Method: "GET", Path: "/admin/course/generate-content/{task_id}"},
			{Method: "GET", Path: "/admin/courses"},
			{Method: "GET", Path: "/admin/course/{course_id}"},
			{Method: "GET", Path: "/admin/course/{course_id}/sort-neighbors"},
			{Method: "POST", Path: "/admin/course"},
			{Method: "PUT", Path: "/admin/course/{course_id}"},
			{Method: "PUT", Path: "/admin/course/{course_id}/public-visibility"},
			{Method: "PUT", Path: "/admin/course/{course_id}/sort", NoData: true},
			{Method: "DELETE", Path: "/admin/course/{course_id}"},
			{Method: "POST", Path: "/admin/course/{course_id}/chapter"},
			{Method: "PUT", Path: "/admin/chapter/{chapter_id}"},
			{Method: "POST", Path: "/admin/chapter/{chapter_id}/approve-review"},
			{Method: "POST", Path: "/admin/chapter/{chapter_id}/reject-review"},
			{Method: "DELETE", Path: "/admin/chapter/{chapter_id}"},
			// #2499 C9 审核队列：队列读面 + 在审快照预览 + 批量过审/驳回
			{Method: "GET", Path: "/admin/chapter-reviews/pending"},
			{Method: "GET", Path: "/admin/chapter-reviews/{chapter_id}/snapshot"},
			{Method: "POST", Path: "/admin/chapter-reviews/batch-approve"},
			{Method: "POST", Path: "/admin/chapter-reviews/batch-reject"},
			{Method: "GET", Path: "/admin/ai-configs"},
			{Method: "POST", Path: "/admin/ai-configs", NoData: true},
			{Method: "PUT", Path: "/admin/ai-configs/{id}", NoData: true},
			{Method: "DELETE", Path: "/admin/ai-configs/{id}", NoData: true},
			{Method: "POST", Path: "/admin/ai-configs/{id}/test", NoData: true},
			{Method: "GET", Path: "/admin/ai-feature-bindings"},
			{Method: "PUT", Path: "/admin/ai-feature-bindings/{feature_key}", NoData: true},
			{Method: "DELETE", Path: "/admin/ai-feature-bindings/{feature_key}/configs/{config_id}", NoData: true},
			{Method: "GET", Path: "/admin/profile-reviews"},
			{Method: "POST", Path: "/admin/profile-reviews/{id}/approve"},
			{Method: "POST", Path: "/admin/profile-reviews/{id}/reject"},
			{Method: "GET", Path: "/admin/audit-logs"},
			{Method: "GET", Path: "/admin/export/students", NoData: true},
			{Method: "GET", Path: "/admin/export/questions", NoData: true},
			{Method: "GET", Path: "/admin/export/evaluations", NoData: true},
		},
	},

	{
		Name:  "points",
		Title: "积分（/api/points/*：余额 / 流水 / 任务中心 / 课程与商城兑换）",
		Roots: []string{
			"points.PointsBalanceResult",
			"points.PointsLedgerResult",
			"points.PointsTasksResult",
			"points.PointsClaimResult",
			"points.RedeemResult",
			"points.ShopItemsResult",
			"points.MallBrowseResult",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/points/balance"},
			{Method: "GET", Path: "/points/ledger"},
			{Method: "GET", Path: "/points/tasks"},
			{Method: "GET", Path: "/points/shop/items"},
			{Method: "POST", Path: "/points/tasks/{code}/claim"},
			{Method: "POST", Path: "/points/shop/course/{courseId}/redeem"},
			{Method: "POST", Path: "/points/shop/{sku}/redeem"},
			{Method: "POST", Path: "/points/shop/{sku}/browse"},
		},
	},

	{
		Name:  "featured",
		Title: "内容精选管理端（/api/admin/featured-content*：列表 / 详情 / 增删改 / 发布 / 图片上传 / docx 导入 / 按 id 重转）",
		// 公开精选端点（/featured-contents、/featured-content/{id}、/featured-content/{id}/view）
		// 的主要消费者是独立 Nuxt 门户仓（ADR-0001）；**详情**自 ADR-0049 决策 4 起多了一个
		// 消费者：训练域 Web 的「内容精选详情页」（搜索结果落点），故详情类型与端点在此登记。
		Roots: []string{
			"featured.FeaturedContentPageResult",
			"featured.FeaturedContentAdminPageResult", // 管理端列表（#1748 起带 scheduled_at，与公开那份分开）
			"featured.FeaturedContentAdminDetailDTO",
			"featured.FeaturedContentDetailDTO",
			"featured.FeaturedDeleteResult",
			"featured.FeaturedDocxUploadResult", // docx 导入（2026-11）
			"featured.FeaturedReconvertResult",  // 按 id 重转（#2980，单篇与批量同一入口）
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/featured-contents"},
			{Method: "GET", Path: "/featured-content/{id}"},
			{Method: "GET", Path: "/admin/featured-contents"},
			{Method: "GET", Path: "/admin/featured-content/{id}"},
			{Method: "POST", Path: "/admin/featured-content"},
			{Method: "PUT", Path: "/admin/featured-content/{id}"},
			{Method: "DELETE", Path: "/admin/featured-content/{id}"},
			{Method: "POST", Path: "/admin/featured-content/{id}/publish"},
			{Method: "POST", Path: "/admin/featured-content/upload-image", NoData: true},
			{Method: "POST", Path: "/admin/featured-content/upload-docx"},
			{Method: "POST", Path: "/admin/featured-content/reconvert"},
		},
	},

	{
		// ADR-0048 决策 7 的第八片。SSE 流式对话（POST /ai-assistant/chat）与事件 payload
		// 按决策 6 明确排除：它不走统一信封、没有 data 类型可指认，故**不登记**在端点表里
		//（排除口径写在 Title，会渲染进生成物头部）。
		Name:  "aiAssistant",
		Title: "AI 助手信封面（/api/ai-assistant/*：模型 / 会话 / 消息 / 用户模型 / 诊断引导 / 诊断配图）；SSE 流式对话 POST /ai-assistant/chat 不走统一信封、事件 payload 不定型，不在本域生成面（ADR-0048 决策 6）",
		Roots: []string{
			"aiassistant.ModelOption",
			"aiassistant.AIAssistantModeModels",
			"aiassistant.UserModelDTO",
			"aiassistant.AIChatSessionDTO",
			"aiassistant.AIChatMessageDTO",
			"aiassistant.AISessionRenameResultDTO",
			"aiassistant.AIImageUploadResultDTO",
			// 票 2242：v2 引导只读面的四个结果类型（品牌卡 + 高频问题 / 系统型号 / 故障现象 / 码体检）。
			"aiassistant.DiagnosisIntents",
			"aiassistant.DiagnosisCatalogItems",
			"aiassistant.DiagnosisCodeHint",
			"aiassistant.DiagnosisHealth",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/ai-assistant/models"},
			{Method: "GET", Path: "/ai-assistant/modes"},
			{Method: "GET", Path: "/ai-assistant/user-models"},
			{Method: "POST", Path: "/ai-assistant/user-models", NoData: true},
			{Method: "DELETE", Path: "/ai-assistant/user-models/{id}", NoData: true},
			{Method: "GET", Path: "/ai-assistant/sessions"},
			{Method: "POST", Path: "/ai-assistant/sessions"},
			{Method: "DELETE", Path: "/ai-assistant/sessions/{id}", NoData: true},
			{Method: "PATCH", Path: "/ai-assistant/sessions/{id}/title"},
			{Method: "GET", Path: "/ai-assistant/sessions/{id}/messages"},
			{Method: "POST", Path: "/ai-assistant/upload-image"},
			// 票 2242：v2 引导只读面五条（health 只投影 ok / app_configured，其余字段不出站）。
			{Method: "GET", Path: "/ai-assistant/diagnosis/intents"},
			{Method: "GET", Path: "/ai-assistant/diagnosis/systems"},
			{Method: "GET", Path: "/ai-assistant/diagnosis/faults"},
			{Method: "GET", Path: "/ai-assistant/diagnosis/code-hint"},
			{Method: "GET", Path: "/ai-assistant/diagnosis/health"},
			// 回答配图是原样字节流（非信封），无 data 指认 —— 显式登记为有意无载荷。
			// 品牌/车型/故障码/手册四条旧只读代理随 v1 通道退役删除（票 2237）。
			{Method: "GET", Path: "/ai-assistant/diagnosis/ossimg/{filepath}", NoData: true},
		},
	},

	{
		Name:  "valuation",
		Title: "残值评估（/api/valuation/*：字典 / 评估 / 电池 RUL / 报告 / 平行 auth / 管理端 CRUD）",
		Roots: []string{
			"valuation.EvaluationResponse",
			"valuation.EvaluationDetail",
			"valuation.ValuationDraft",
			"valuation.ConversationOperation",
			"valuation.ValuationSuggestionResult",
			"valuation.ValuationChatTurnRequest",
			"valuation.WorkspaceDraftRequest",
			"valuation.TrialResponse",
			"valuation.TrialControlResponse",
			"valuation.TrialPoliciesResponse",
			"valuation.TrialMetricsResponse",
			"valuation.DimensionScore",
			"valuation.CreateBatteryResponse",
			"valuation.ListBatteryResponse",
			"valuation.BatteryEvaluation",
			"valuation.BatteryEvaluationSummary",
			"valuation.CycleFeature",
			"valuation.RawStats",
			"valuation.FeatureImportance",
			"valuation.AlgorithmParameters",
			"valuation.Brand",
			"valuation.VehicleType",
			"valuation.Series",
			"valuation.Tonnage",
			"valuation.MastType",
			"valuation.MastHeight",
			"valuation.BatteryTypeDict",
			"valuation.TransmissionType",
			"valuation.EngineType",
			"valuation.SeriesConfigOptions",
			"valuation.ConditionRating",
			"valuation.RegionCoefficient",
			"valuation.CoefficientConfig",
			"valuation.OriginalPrice",
			"valuation.ConfigOption",
		},
		// 域内完整（ADR-0048 决策 2）：估值 Web 消费面（frontend/src/api/valuation/*，
		// baseURL 前缀 /api/valuation）+ 该域全部已注册路由。
		// NoData：估值登出（refresh_token 自证身份吊销，响应 data 为 null 是有意的）。
		// 非统一信封端点（gin.H / 裸 c.JSON，7 处）**登记不改造**（issue #967 决策 2）：
		// 注解用 swag 内联 object{} 如实描述形状，故仍有 data 指认、不登记 NoData。
		Endpoints: []Endpoint{
			// 公开组：字典只读
			{Method: "GET", Path: "/valuation/dictionaries/brands"},
			{Method: "GET", Path: "/valuation/dictionaries/vehicle-types"},
			{Method: "GET", Path: "/valuation/dictionaries/series"},
			{Method: "GET", Path: "/valuation/dictionaries/tonnages"},
			{Method: "GET", Path: "/valuation/dictionaries/config-types"},
			{Method: "GET", Path: "/valuation/dictionaries/mast-types"},
			{Method: "GET", Path: "/valuation/dictionaries/mast-heights"},
			{Method: "GET", Path: "/valuation/dictionaries/battery-types"},
			{Method: "GET", Path: "/valuation/dictionaries/transmission-types"},
			{Method: "GET", Path: "/valuation/dictionaries/engine-types"},
			{Method: "GET", Path: "/valuation/dictionaries/series-config-options"},
			{Method: "GET", Path: "/valuation/dictionaries/condition-ratings"},
			{Method: "GET", Path: "/valuation/dictionaries/provinces"},
			{Method: "GET", Path: "/valuation/dictionaries/cities"},
			{Method: "GET", Path: "/valuation/dictionaries/coefficient-configs"},
			{Method: "GET", Path: "/valuation/dictionaries/earliest-factory-year"},
			// 公开组：管理端聚合与分页（admin.ts 消费）
			{Method: "GET", Path: "/valuation/dictionaries/algorithm-parameters"},
			{Method: "GET", Path: "/valuation/dictionaries/original-prices"},
			{Method: "GET", Path: "/valuation/dictionaries/region-coefficients"},
			// 公开组：评估统计与报告生成（子模块探活 GET /valuation/health 刻意不登记，理由见包注释）
			{Method: "GET", Path: "/valuation/evaluations/stats"},
			{Method: "POST", Path: "/valuation/evaluations/{id}/report"},
			{Method: "GET", Path: "/valuation/evaluations/{id}/report", NoData: true},
			{Method: "POST", Path: "/valuation/battery/evaluations/{id}/report"},
			{Method: "GET", Path: "/valuation/battery/evaluations/{id}/report", NoData: true},
			// 公开组：估值登出（有意无载荷）
			{Method: "POST", Path: "/valuation/auth/logout", NoData: true},
			// 公开组：参考试算（匿名可调、不读写用户资源；全局开关默认关闭，显式 demo/pilot
			// 仍须命中服务端冻结的组合 allowlist，生产禁止 demo）——不是 CapValuationUse 鉴权组。
			{Method: "POST", Path: "/valuation/trials"},
			// 可选认证组：匿名可提交（登录则记录 user_id）
			{Method: "POST", Path: "/valuation/evaluations"},
			{Method: "POST", Path: "/valuation/battery/evaluations"},
			{Method: "POST", Path: "/valuation/conversation/drafts"},
			{Method: "POST", Path: "/valuation/conversation/turns"},
			{Method: "POST", Path: "/valuation/conversation/workspace-draft"},
			{Method: "GET", Path: "/valuation/conversation/drafts/{id}"},
			{Method: "PATCH", Path: "/valuation/conversation/drafts/{id}"},
			{Method: "DELETE", Path: "/valuation/conversation/drafts/{id}", NoData: true},
			{Method: "POST", Path: "/valuation/conversation/drafts/{id}/undo"},
			{Method: "POST", Path: "/valuation/conversation/drafts/{id}/suggestions"},
			{Method: "POST", Path: "/valuation/conversation/operations"},
			{Method: "GET", Path: "/valuation/conversation/operations/{id}"},
			{Method: "POST", Path: "/valuation/conversation/explanations"},
			// 估值鉴权组（JWTAuth + CapValuationUse）
			{Method: "GET", Path: "/valuation/evaluations"},
			{Method: "GET", Path: "/valuation/evaluations/{id}"},
			{Method: "GET", Path: "/valuation/battery/evaluations"},
			{Method: "GET", Path: "/valuation/battery/evaluations/{id}"},
			{Method: "GET", Path: "/valuation/auth/me"},
			// 管理端试算控制面（JWTAuth + CapValuationConfig + AuditLog；开关/allowlist/观测，
			// 与下面同前缀的写面同一道门，读接口也走该组）
			{Method: "GET", Path: "/valuation/admin/trials/control"},
			{Method: "PUT", Path: "/valuation/admin/trials/control"},
			{Method: "GET", Path: "/valuation/admin/trials/policies"},
			{Method: "PUT", Path: "/valuation/admin/trials/policies"},
			{Method: "GET", Path: "/valuation/admin/trials/metrics"},
			{Method: "GET", Path: "/valuation/admin/trials/metrics/export", NoData: true},
			// 管理端写面（JWTAuth + CapValuationConfig + AuditLog；描述符注册表驱动）
			{Method: "POST", Path: "/valuation/admin/original-prices"},
			{Method: "PUT", Path: "/valuation/admin/original-prices/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/original-prices/{id}"},
			{Method: "POST", Path: "/valuation/admin/region-coefficients"},
			{Method: "PUT", Path: "/valuation/admin/region-coefficients/{id}"},
			{Method: "PUT", Path: "/valuation/admin/coefficient-configs/{key}"},
			{Method: "POST", Path: "/valuation/admin/brands"},
			{Method: "PUT", Path: "/valuation/admin/brands/{id}"},
			{Method: "POST", Path: "/valuation/admin/vehicle-types"},
			{Method: "PUT", Path: "/valuation/admin/vehicle-types/{id}"},
			{Method: "POST", Path: "/valuation/admin/series"},
			{Method: "PUT", Path: "/valuation/admin/series/{id}"},
			{Method: "POST", Path: "/valuation/admin/tonnages"},
			{Method: "POST", Path: "/valuation/admin/mast-types"},
			{Method: "POST", Path: "/valuation/admin/mast-heights"},
			{Method: "POST", Path: "/valuation/admin/battery-types"},
			{Method: "POST", Path: "/valuation/admin/transmission-types"},
			{Method: "POST", Path: "/valuation/admin/engine-types"},
			{Method: "POST", Path: "/valuation/admin/condition-ratings"},
			{Method: "PUT", Path: "/valuation/admin/condition-ratings/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/brands/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/vehicle-types/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/series/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/tonnages/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/mast-types/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/mast-heights/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/battery-types/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/transmission-types/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/engine-types/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/condition-ratings/{id}"},
			{Method: "DELETE", Path: "/valuation/admin/region-coefficients/{id}"},
		},
	},
	{
		Name:  "note",
		Title: "学员笔记（/api/notes/*：列表 / 新建独立笔记 / 改 / 删）",
		Roots: []string{
			"note.NoteDTO",
			"note.NotePageDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/notes"},
			{Method: "POST", Path: "/notes"},
			{Method: "PUT", Path: "/notes/{id}"},
			// 删除无返回载荷（response.R，无 data）
			{Method: "DELETE", Path: "/notes/{id}", NoData: true},
		},
	},
	{
		Name:  "faq",
		Title: "帮助中心（/api/faq 学员端只读；/api/admin/faq 管理端分类与条目 CRUD）",
		Roots: []string{
			"faq.FaqResult",
			"faq.FaqCategoryDTO",
			"faq.FaqEntryDTO",
			"faq.AdminFaqCategoriesResult",
			"faq.AdminFaqCategoryDTO",
			"faq.AdminFaqEntriesResult",
			"faq.AdminFaqEntryDTO",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/faq"},
			{Method: "GET", Path: "/admin/faq/categories"},
			{Method: "POST", Path: "/admin/faq/categories"},
			{Method: "PUT", Path: "/admin/faq/categories/{id}"},
			// 删除无返回载荷（response.R，无 data）
			{Method: "DELETE", Path: "/admin/faq/categories/{id}", NoData: true},
			{Method: "GET", Path: "/admin/faq/entries"},
			{Method: "POST", Path: "/admin/faq/entries"},
			{Method: "PUT", Path: "/admin/faq/entries/{id}"},
			{Method: "DELETE", Path: "/admin/faq/entries/{id}", NoData: true},
		},
	},

	{Name: "portalshowcase", Title: "官网方案与案例", Roots: []string{"portalshowcase.Entry", "portalshowcase.Industry", "portalshowcase.Asset", "portalshowcase.Stats", "portalshowcase.Collection"}, Endpoints: []Endpoint{
		{Method: "GET", Path: "/portal/solutions"},
		{Method: "GET", Path: "/portal/solutions/{slug}"},
		{Method: "GET", Path: "/portal/cases"},
		{Method: "GET", Path: "/portal/cases/{slug}"},
		{Method: "GET", Path: "/portal/industries"},
		{Method: "GET", Path: "/portal/case-filters"},
		{Method: "GET", Path: "/portal/showcase-featured"},
		{Method: "GET", Path: "/portal/products/{code}/related"},
		{Method: "GET", Path: "/portal/media/{id}/{variant}", NoData: true},
		{Method: "GET", Path: "/admin/portal-showcases"},
		{Method: "GET", Path: "/admin/portal-showcases/stats"},
		{Method: "GET", Path: "/admin/portal-showcases/{code}"},
		{Method: "POST", Path: "/admin/portal-showcases"},
		{Method: "PUT", Path: "/admin/portal-showcases/publication", NoData: true},
		{Method: "POST", Path: "/admin/portal-showcases/{code}/translation", NoData: true},
		{Method: "POST", Path: "/admin/portal-showcases/{code}/translation/review", NoData: true},
		{Method: "PUT", Path: "/admin/portal-showcases/{code}/verification", NoData: true},
		{Method: "GET", Path: "/admin/portal-industries"},
		{Method: "GET", Path: "/admin/portal-media"},
		{Method: "POST", Path: "/admin/portal-media"},
		{Method: "GET", Path: "/admin/portal-media/{id}"},
		{Method: "GET", Path: "/admin/portal-media/{id}/{variant}", NoData: true},
		{Method: "PUT", Path: "/admin/portal-media/{id}", NoData: true},
		{Method: "POST", Path: "/admin/portal-media/{id}/retry", NoData: true},
		{Method: "POST", Path: "/admin/portal-media/{id}/poster", NoData: true},
		{Method: "PUT", Path: "/admin/portal-media/{id}/authorization", NoData: true},
		{Method: "DELETE", Path: "/admin/portal-media/{id}", NoData: true},
	}},
	{Name: "portalproduct",
		Title: "官网产品",
		// Product 必须单独作为根：AdminList 的行是 AdminProduct（嵌入 Product），swag 会把嵌入字段
		// 内联展开、不再产生对 Product 的 $ref，于是 Product 走不到就静默从生成物里消失——
		// 而 POST /admin/portal-products 的响应仍是 portalproduct.Product。
		Roots: []string{"portalproduct.ProductWorkspace", "portalproduct.ProductStats", "portalproduct.AdminList", "portalproduct.ImageUpload", "portalproduct.Preview", "portalproduct.Product", "portalproduct.PublicProduct", "portalproduct.TranslationAudit"},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/portal/products"},
			{Method: "GET", Path: "/portal/products/{code}"},
			{Method: "GET", Path: "/portal/product-counts"},
			{Method: "GET", Path: "/portal/product-images/{id}", NoData: true},
			{Method: "GET", Path: "/admin/portal-products"},
			{Method: "GET", Path: "/admin/portal-products/{code}"},
			{Method: "GET", Path: "/admin/portal-products/stats"},
			{Method: "POST", Path: "/admin/portal-products/{code}/translation/review", NoData: true},
			{Method: "POST", Path: "/admin/portal-products"},
			{Method: "PUT", Path: "/admin/portal-products/publication", NoData: true},
			{Method: "POST", Path: "/admin/portal-products/images"},
			{Method: "GET", Path: "/admin/portal-products/images/{id}", NoData: true},
			{Method: "GET", Path: "/admin/portal-products/import/template", NoData: true},
			{Method: "POST", Path: "/admin/portal-products/import/preview"},
			{Method: "POST", Path: "/admin/portal-products/import/confirm"},
			{Method: "GET", Path: "/admin/portal-products/translation-audit"},
			{Method: "POST", Path: "/admin/portal-products/translation-repairs", NoData: true},
			{Method: "POST", Path: "/admin/portal-products/translation-confirmations", NoData: true},
			{Method: "POST", Path: "/admin/portal-products/{code}/translation", NoData: true},
			{Method: "POST", Path: "/admin/portal-products/{code}/translation/retry", NoData: true},
			// 删除无返回载荷（response.R，无 data）；版本号走 query（DELETE 不带 body）。
			{Method: "DELETE", Path: "/admin/portal-products/{code}", NoData: true},
		},
	},
	{
		// #2070 / ADR-0089：反馈小域——学员面提交与本人历史，管理面列表与标记已处理。
		Name:  "feedback",
		Title: "反馈（/api/feedback 学员提交与本人历史；/api/admin/feedback 管理端列表与标记已处理）",
		Roots: []string{
			"feedback.FeedbackDTO",
			"feedback.FeedbackListResult",
		},
		Endpoints: []Endpoint{
			{Method: "POST", Path: "/feedback"},
			{Method: "GET", Path: "/feedback"},
			{Method: "GET", Path: "/admin/feedback"},
			{Method: "POST", Path: "/admin/feedback/{id}/handle"},
		},
	},

	{
		// 域边界按**前端模块**切（#1097 补登记）：frontend/src/api/inspection.ts 是管理端页面级
		// 分组，不是后端蓝图分组 —— 该模块消费 8 个端点，其中 4 条的后端面在 internal/inspection/handler.go
		// 注册函数下（本域），另 4 条（/admin/jobs*、/admin/job-reports*）落在既有 job 域（#1100）。
		Name:  "inspection",
		Title: "管理端巡检面（frontend/src/api/inspection.ts 的 4 条：简历查看留痕 / 联系方式交换申请 / 已受理后删除计数 / 积分流水）",
		Roots: []string{
			"inspection.RecruitResumeViewDTO",
			"inspection.ContactRequestRowDTO",
			"inspection.InspectionCountDTO",
			"points.PointsLedgerResult",
		},
		Endpoints: []Endpoint{
			{Method: "GET", Path: "/admin/recruit/views"},
			{Method: "GET", Path: "/admin/recruit/requests"},
			{Method: "GET", Path: "/admin/inspection/deleted-after-accepted"},
			{Method: "GET", Path: "/admin/points/ledger"},
		},
	},
}
