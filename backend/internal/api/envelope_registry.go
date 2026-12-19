// Package api 实现 HTTP handlers。
// 本文件：列表端点**信封登记表**（ADR-0056 §1 / issue #1095）。
//
// 背景：26 个域各自声明 page struct，键集合/键序/方言（pages 还是 page_size）各不相同，
// 两处 api 层手拼 gin.H 信封，还有一处「只服务 swagger 的类型」而运行时出字节的是 map。
// 本表把「每个列表结果类型的键集合 + 键序 + 方言 + 出现的端点」收成一份声明：
//
//   - **只登记不改值**：两种方言（pages / page_size）原样保留，改名是破坏性契约变更
//     （ADR-0048「只增不破」），另案处理。
//   - 键序 = 输出字节序（ADR-0009 §2），由 envelope_registry_test.go 的形状锁逐行反射验证
//     （marshal 零值 → 取顶层 key 顺序 == Keys），字段声明序写错立刻红。
//   - 覆盖锁：每个「含 total + 切片字段」的导出结果类型都必须出现在本表里（信封或载荷，
//     载荷须写明理由）；漏登记直接红。
//   - 装配单点：新端点不再手拼 map —— 有域内 DTO 用域内 page struct；没有的用
//     paging.ItemsPage[T]（键序 items/page/page_size/total）。
//
// 一行 = 一个结果类型，它的全部端点在 Endpoints 里列全（端点跨行唯一，测试断言）。
package api

import (
	"forklift-training/internal/admin"
	"forklift-training/internal/audit"
	"forklift-training/internal/auth"
	"forklift-training/internal/checkin"
	"forklift-training/internal/contribution"
	"forklift-training/internal/core"
	"forklift-training/internal/course"
	"forklift-training/internal/favorite"
	"forklift-training/internal/featured"
	"forklift-training/internal/feedback"
	"forklift-training/internal/forum"
	"forklift-training/internal/inspection"
	"forklift-training/internal/job"
	"forklift-training/internal/material"
	"forklift-training/internal/mockexam"
	"forklift-training/internal/note"
	"forklift-training/internal/notification"
	"forklift-training/internal/points"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/portalshowcase"
	"forklift-training/internal/practicemode"
	"forklift-training/internal/questionbank"
	"forklift-training/internal/questioninteraction"
	"forklift-training/internal/recruit"
	"forklift-training/internal/search"
	"forklift-training/internal/student"
	"forklift-training/internal/valuation"
	"forklift-training/internal/wrongquestion"
	"forklift-training/pkg/paging"
)

// EnvelopeSpec 一条列表端点信封登记：结果类型 + 键集合/键序 + 方言 + 端点清单。
type EnvelopeSpec struct {
	// Result 结果类型全名（包名.类型名），必须与 Sample 的 reflect 类型名一致。
	Result string
	// Endpoints 该结果类型当前出现的端点（"METHOD 路径"，路径用 swagger @Router 形态）。
	Endpoints []string
	// Keys 键集合 + 键序（= 输出的字节序，ADR-0009 §2）。
	Keys []string
	// Dialect 分页元数据方言（paging.DialectPages / DialectPageSize / DialectNone）。
	Dialect paging.Dialect
	// Sample 该结果类型的零值：形状锁（reflect + json.Marshal）用它验证 Result / Keys。
	Sample any
}

// PayloadSpec 含 total 但**不是**分页信封的结果类型（登记理由）。
// 覆盖锁据此不把它们算作漏登记——它们的 total 是「总量」，不是「列表总条数」。
type PayloadSpec struct {
	Result string
	Reason string
}

// envelopeRegistry 信封登记表（按 Result 字典序）。
var envelopeRegistry = []EnvelopeSpec{
	{Result: "audit.AuditLogPageResult", Endpoints: []string{"GET /admin/audit-logs"},
		Keys: []string{"items", "page", "pages", "total"}, Dialect: paging.DialectPages,
		Sample: audit.AuditLogPageResult{}},
	{Result: "valuation.ListBatteryResponse", Endpoints: []string{"GET /valuation/battery/evaluations"},
		Keys: []string{"total", "items"}, Dialect: paging.DialectNone,
		Sample: valuation.ListBatteryResponse{}},
	{Result: "paging.ItemsPage[inspection.ContactRequestRowDTO]", Endpoints: []string{"GET /admin/recruit/requests"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: paging.ItemsPage[inspection.ContactRequestRowDTO]{}},
	{Result: "paging.ItemsPage[inspection.RecruitResumeViewDTO]", Endpoints: []string{"GET /admin/recruit/views"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: paging.ItemsPage[inspection.RecruitResumeViewDTO]{}},
	{Result: "job.ApplicationListResult", Endpoints: []string{"GET /resume/applications"},
		Keys: []string{"items", "total", "page", "page_size"}, Dialect: paging.DialectPageSize,
		Sample: job.ApplicationListResult{}},
	{Result: "checkin.CheckInRankResult", Endpoints: []string{"GET /check-in/rank"},
		Keys: []string{"items", "total", "page", "pages", "me"}, Dialect: paging.DialectPages,
		Sample: checkin.CheckInRankResult{}},
	{Result: "core.ContactRequestListResult", Endpoints: []string{"GET /recruit/contact-requests", "GET /resume/contact-requests"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: core.ContactRequestListResult{}},
	{Result: "contribution.ContributionPageResult", Endpoints: []string{"GET /contributions", "GET /contributions/mine", "GET /admin/contributions/pending"},
		Keys: []string{"items", "total", "page", "page_size"}, Dialect: paging.DialectPageSize,
		Sample: contribution.ContributionPageResult{}},
	{Result: "contribution.ContributionReportPageResult", Endpoints: []string{"GET /admin/contributions/reports"},
		Keys: []string{"items", "total", "page", "page_size"}, Dialect: paging.DialectPageSize,
		Sample: contribution.ContributionReportPageResult{}},
	{Result: "course.CoursePageResult", Endpoints: []string{"GET /courses", "GET /admin/courses", "GET /tutor/courses"},
		Keys: []string{"courses", "page", "pages", "total"}, Dialect: paging.DialectPages,
		Sample: course.CoursePageResult{}},
	{Result: "course.PublicCoursePageDTO", Endpoints: []string{"GET /catalog/courses"},
		Keys: []string{"courses", "page", "pages", "total"}, Dialect: paging.DialectPages,
		Sample: course.PublicCoursePageDTO{}},
	// #2753 独立公开网校目录：与既有公开目录同为 pages 方言（键序：courses/page/pages/total），
	// 但行形状多了 course_count 之外的判据差异，故是独立容器而非复用。
	{Result: "course.PublicSchoolCoursePageDTO", Endpoints: []string{"GET /public-school/courses"},
		Keys: []string{"courses", "page", "pages", "total"}, Dialect: paging.DialectPages,
		Sample: course.PublicSchoolCoursePageDTO{}},
	// #2499 C9 章节审核队列：显式 page/page_size/total（沿 paging.QueryWithMax 的 DialectPageSize 口径，
	// 与 CoursePageResult 的 pages 口径不同——队列页不需要总页数）。
	{Result: "course.ChapterReviewQueueResult", Endpoints: []string{"GET /admin/chapter-reviews/pending"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: course.ChapterReviewQueueResult{}},
	{Result: "favorite.FavoritePageResult", Endpoints: []string{"GET /favorites"},
		Keys: []string{"page", "pages", "total", "favorites"}, Dialect: paging.DialectPages,
		Sample: favorite.FavoritePageResult{}},
	{Result: "featured.FeaturedContentPageResult", Endpoints: []string{"GET /featured-contents"},
		Keys: []string{"items", "page", "pages", "total"}, Dialect: paging.DialectPages,
		Sample: featured.FeaturedContentPageResult{}},
	// 管理端列表自 #1748 起另有类型（多一列 scheduled_at）：公开接口零变更的那条承诺，
	// 靠这两个容器分家来守——信封键一致，行形状不同。
	{Result: "featured.FeaturedContentAdminPageResult", Endpoints: []string{"GET /admin/featured-contents"},
		Keys: []string{"items", "page", "pages", "total"}, Dialect: paging.DialectPages,
		Sample: featured.FeaturedContentAdminPageResult{}},
	{Result: "forum.ForumReportPageResult", Endpoints: []string{"GET /admin/forum/reports"},
		Keys: []string{"page", "pages", "total", "reports"}, Dialect: paging.DialectPages,
		Sample: forum.ForumReportPageResult{}},
	{Result: "forum.ForumTopicDetailDTO", Endpoints: []string{"GET /forum/topics/{id}", "GET /admin/forum/topics/{id}"},
		Keys: []string{"page", "pages", "replies", "topic", "total"}, Dialect: paging.DialectPages,
		Sample: forum.ForumTopicDetailDTO{}},
	{Result: "forum.ForumTopicPageResult", Endpoints: []string{
		"GET /forum/topics", "GET /admin/forum/topics", "GET /forum/my-topics",
		"GET /forum/my-liked-topics", "GET /forum/my-observed", "GET /forum/my-view-history"},
		Keys: []string{"page", "pages", "topics", "total"}, Dialect: paging.DialectPages,
		Sample: forum.ForumTopicPageResult{}},
	{Result: "practicemode.HistoryResultDTO", Endpoints: []string{"GET /practice-mode/history"},
		Keys: []string{"total", "page", "page_size", "records"}, Dialect: paging.DialectPageSize,
		Sample: practicemode.HistoryResultDTO{}},
	{Result: "admin.HrwaiUserPageResult", Endpoints: []string{"GET /admin/hrwai-users"},
		Keys: []string{"list", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: admin.HrwaiUserPageResult{}},
	{Result: "job.JobListResult", Endpoints: []string{"GET /jobs", "GET /recruit/jobs"},
		Keys: []string{"items", "total"}, Dialect: paging.DialectNone,
		Sample: job.JobListResult{}},
	{Result: "material.MaterialPageResult", Endpoints: []string{"GET /materials", "GET /student/materials"},
		Keys: []string{"page", "pages", "total", "materials"}, Dialect: paging.DialectPages,
		Sample: material.MaterialPageResult{}},
	{Result: "mockexam.MockExamHistoryDTO", Endpoints: []string{"GET /mock-exam/history", "GET /mock-exam/in-progress"},
		Keys: []string{"total", "page", "page_size", "exams"}, Dialect: paging.DialectPageSize,
		Sample: mockexam.MockExamHistoryDTO{}},
	{Result: "forum.MyReplyPageResult", Endpoints: []string{"GET /forum/my-replies"},
		Keys: []string{"page", "pages", "total", "replies"}, Dialect: paging.DialectPages,
		Sample: forum.MyReplyPageResult{}},
	{Result: "note.NotePageDTO", Endpoints: []string{"GET /notes"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: note.NotePageDTO{}},
	{Result: "notification.NotificationListPageResult", Endpoints: []string{"GET /notifications"},
		Keys: []string{"items", "page", "pages", "total", "unread_count"}, Dialect: paging.DialectPages,
		Sample: notification.NotificationListPageResult{}},
	{Result: "points.PointsLedgerResult", Endpoints: []string{"GET /points/ledger", "GET /admin/points/ledger"},
		Keys: []string{"items", "total", "page", "pages"}, Dialect: paging.DialectPages,
		Sample: points.PointsLedgerResult{}},
	{Result: "auth.ProfileChangeRequestPageResult", Endpoints: []string{"GET /admin/profile-reviews"},
		Keys: []string{"page", "pages", "requests", "total"}, Dialect: paging.DialectPages,
		Sample: auth.ProfileChangeRequestPageResult{}},
	{Result: "questioninteraction.QuestionCommentPageResult", Endpoints: []string{"GET /questions/{question_id}/comments"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: questioninteraction.QuestionCommentPageResult{}},
	{Result: "questionbank.QuestionPageDTO", Endpoints: []string{"GET /question-bank/questions"},
		Keys: []string{"page", "page_size", "questions", "total"}, Dialect: paging.DialectPageSize,
		Sample: questionbank.QuestionPageDTO{}},
	{Result: "recruit.RecruitListResult", Endpoints: []string{"GET /recruit/resumes"},
		Keys: []string{"items", "total"}, Dialect: paging.DialectNone,
		Sample: recruit.RecruitListResult{}},
	{Result: "job.RecruiterApplicationListResult", Endpoints: []string{"GET /recruit/jobs/{id}/applications"},
		Keys: []string{"items", "total", "page", "page_size", "unread_count", "job_title"}, Dialect: paging.DialectPageSize,
		Sample: job.RecruiterApplicationListResult{}},
	{Result: "auth.RecruiterListResult", Endpoints: []string{"GET /admin/recruiters"},
		Keys: []string{"total", "page", "items"}, Dialect: paging.DialectNone,
		Sample: auth.RecruiterListResult{}},
	{Result: "job.ReportListResult", Endpoints: []string{"GET /admin/job-reports"},
		Keys: []string{"items", "total", "page", "page_size"}, Dialect: paging.DialectPageSize,
		Sample: job.ReportListResult{}},
	{Result: "search.SearchPageDTO", Endpoints: []string{"GET /search"},
		Keys: []string{"keyword", "type", "total", "page", "pages", "items"}, Dialect: paging.DialectPages,
		Sample: search.SearchPageDTO{}},
	{Result: "student.StudyRecordPageResult", Endpoints: []string{"GET /student/records"},
		Keys: []string{"page", "pages", "records", "total"}, Dialect: paging.DialectPages,
		Sample: student.StudyRecordPageResult{}},
	{Result: "admin.TutorListDTO", Endpoints: []string{"GET /admin/tutors"},
		Keys: []string{"total", "page", "tutors"}, Dialect: paging.DialectNone,
		Sample: admin.TutorListDTO{}},
	{Result: "wrongquestion.WrongQuestionPageDTO", Endpoints: []string{"GET /wrong-questions"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: wrongquestion.WrongQuestionPageDTO{}},
	// #2070 / ADR-0089：反馈列表（学员历史与管理端列表同一形状）。
	{Result: "feedback.FeedbackListResult", Endpoints: []string{"GET /feedback", "GET /admin/feedback"},
		Keys: []string{"items", "page", "page_size", "total"}, Dialect: paging.DialectPageSize,
		Sample: feedback.FeedbackListResult{}},
	// 官网产品管理端列表：分页元数据与 categories / translations 同信封（一个响应带三样），
	// 键序 = AdminList 的字段声明序，故 products 在前、total 不在最后一行。
	{Result: "portalshowcase.Collection", Endpoints: []string{"GET /portal/solutions", "GET /portal/solutions/{slug}", "GET /portal/cases", "GET /portal/cases/{slug}", "GET /portal/industries", "GET /portal/case-filters", "GET /portal/showcase-featured", "GET /portal/products/{code}/related"}, Keys: []string{"items", "industries", "total", "filters"}, Dialect: paging.DialectNone, Sample: portalshowcase.Collection{}},
	{Result: "portalproduct.AdminList", Endpoints: []string{"GET /admin/portal-products"},
		Keys:    []string{"products", "page", "page_size", "total", "categories", "translations", "translation_pending"},
		Dialect: paging.DialectPageSize,
		Sample:  portalproduct.AdminList{}},
}

// totalPayloadRegistry 含 total + 切片字段、但不是分页信封的结果类型（理由逐条登记）。
var totalPayloadRegistry = []PayloadSpec{
	{Result: "checkin.CheckInCalendarResult",
		Reason: "打卡日历：days 是整月逐日数组、total 是累计打卡天数，不是列表页"},
	{Result: "course.CourseFacets",
		Reason: "管理端课程分页响应内的分类计数 facet：categories 是分类计数数组、total 是 facet 总数，不是独立列表"},
	{Result: "core.GenTaskStatus",
		Reason: "内容生成任务进度：results 是章节生成结果、total/completed 是任务进度，不是列表页"},
	{Result: "practicemode.PracticeStartResultDTO",
		Reason: "练习会话载荷：questions 是本次会话题集、total/completed 是会话进度，不是列表页"},
	{Result: "practicemode.PracticeStatsDTO",
		Reason: "练习统计总览：by_type/by_tag 是维度明细、total 是作答总数（无 page 元数据，不是列表页）"},
	{Result: "search.SearchSectionDTO",
		Reason: "搜索分区片段：由 SearchPageDTO 信封承载，分区自身不分页（无 page 元数据、无独立端点）"},
}

// Envelopes 返回信封登记表副本（调用方改不动登记表）。
func Envelopes() []EnvelopeSpec {
	out := make([]EnvelopeSpec, len(envelopeRegistry))
	copy(out, envelopeRegistry)
	return out
}

// Payloads 返回「含 total 的非信封载荷」登记副本。
func Payloads() []PayloadSpec {
	out := make([]PayloadSpec, len(totalPayloadRegistry))
	copy(out, totalPayloadRegistry)
	return out
}
