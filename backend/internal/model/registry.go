package model

// 模型清单一处声明（ADR-0047 §6 / spec #933）：模型按**域块**成块声明，块内与块间顺序
// **逐字保持**原 testutil 中心表的顺序——AutoMigrate 依赖这个顺序建外键。
//
// 为什么放在 model 包：清单是领域事实（哪些表属于哪个域），不是测试设施细节；
// testutil 只做汇总（NewMemoryDB/NewFileDB 调 AllModels()），不再维护第二份平表。
//
// 新增模型 = 在所属域块里加一行；漏加的症状是「测试里表不存在」，由本包的形状锁兜住。

// ModelBlock 一个域块：域名 + 该块的模型（按外键依赖顺序）。
type ModelBlock struct {
	Name   string
	Models []any
}

// ModelBlocks 全部域块（顺序即建表顺序）。
var ModelBlocks = []ModelBlock{
	{
		Name: "账号与身份",
		Models: []any{
			&Credential{},
			&HrwaiUser{},
			&RecruiterUser{},
			&JobCard{},
		},
	},
	{
		Name: "通知、审计与账号管理",
		Models: []any{
			&Notification{},
			&AuditLog{},
			&ProfileChangeRequest{},
			&AdminRole{}, // 先建角色：admin.role_id 外键指向它（#1618 段1）
			&Admin{},

			&AdminRoleCapability{},
			&TutorRole{}, // 先建角色：tutor.role_id 外键指向它（#2599 E1）
			&Tutor{},
			&TutorRoleCapability{},
		},
	},
	{
		Name: "培训目录与学习",
		Models: []any{
			&TrainingCategory{},
			&Course{},
			&Specialty{},
			&Position{},
			&CourseLevel{},
			&CertificateTemplate{},
			&CoursePrerequisite{},
			&Chapter{},
			&ChapterFile{},
			&ChapterContentSlot{}, // 章节审核版本槽（#2498）：在审快照/已发布槽
			&ChapterFileSlot{},
			&StudyRecord{},
			&CourseView{}, // 浏览课程事实源（#2065）：依赖 hrwai_users 与 course（两块都先建）
		},
	},
	{
		Name: "导师文件库与分片上传",
		Models: []any{
			&TutorCourseClaim{}, // 课程认领（#2596）：依赖 tutor（上块）与 course（培训目录块）
			&TutorFile{},
			&TutorUploadSession{}, // 先建会话：tutor_upload_part 外键指向它
			&TutorUploadPart{},
		},
	},
	{
		Name: "题库与练习",
		Models: []any{
			&Question{},
			&QuestionTag{},
			&QuestionTagRelation{},
			&QuestionComment{},
			&Note{},
			&QuestionPracticeRecord{},
			&PracticeProgress{},
			&WrongQuestion{},
			&WrongQuestionCategory{},
		},
	},
	{
		Name: "考试",
		Models: []any{
			&MockExam{},
			&RealExamPaper{},
			&RealExamPaperQuestion{},
		},
	},
	{
		Name: "论坛与互动",
		Models: []any{
			&ForumTopic{},
			&ForumReply{},
			&ForumMention{},
			&ForumTopicLike{},
			&ForumReplyLike{},
			&ForumCheckIn{},
			&ForumTopicView{},
			&Favorite{},
			&ForumReport{},
		},
	},
	{
		Name: "横切与配置",
		Models: []any{
			&AIGenerationLog{},
			&AsyncTask{},
			&FeaturedContent{},
			// 转换状态挂在 docx URL 上（#2976）：上传即转，早于 featured_content 建行。
			&FeaturedDocxConversion{},
			&SearchFact{},
			&SystemSetting{},
			// 带 TTL 的临时 KV（#2109：验证码 / 图形码 / JWT 黑名单）。无外键，
			// 摆在块尾即可；漏了它 SQLite 测试库会「找不到表」。
			&EphemeralKV{},
		},
	},
	{
		Name: "残值评估",
		Models: []any{
			&ValuationOperation{},
			&ValuationSuggestionCall{},
			&ValuationSuggestionBudget{},
			&ValuationExplanationCall{},
		},
	},
	{
		Name: "AI",
		Models: []any{
			&AIConfig{},
			&AIFeatureBinding{},
			&AIChatSession{},
			&AIChatMessage{},
			&AIUserModel{},
		},
	},
	{
		Name: "积分",
		Models: []any{
			&PointsLedger{},
			&PointsTaskConfig{},
			&PointsTaskClaim{},
			&PointsUserProgress{},
			&PointsShopItem{},
			&MallView{}, // 游览商城事实源（#2550）：依赖 hrwai_users 与 points_shop_item
			&UserEntitlement{},
			&PointsEntryIdem{},
		},
	},
	{
		Name: "招聘",
		Models: []any{
			&RecruitResumeView{},
			&ContactRequest{},
			&JobPosting{},
			&JobCredentialRequirement{}, // 依赖 job_postings 与 credential（两块都先建）
			&JobApplication{},
			&JobReport{},
		},
	},
	{
		Name: "投稿",
		Models: []any{
			&UserContribution{},
			&UserContributionFile{},
			&ContributionDownload{},
			&ContributionReport{},
		},
	},
	{
		Name: "残值评估",
		Models: []any{
			&ValuationTrialPolicy{},
			&ValuationTrialSnapshot{},
			&ValuationTrialControl{},
			&ValuationTrialMetric{},
		},
	},
	{
		Name: "帮助中心",
		Models: []any{
			&FaqCategory{}, // 先建分类：faq.category_id 外键指向它
			&Faq{},
		},
	},
	{
		Name: "反馈",
		Models: []any{
			&Feedback{}, // 依赖 hrwai_users 与 admin（两块都先建）
		},
	},
}

// AllModels 按域块顺序汇总全部模型（建表顺序的唯一来源）。
func AllModels() []any {
	total := 0
	for _, b := range ModelBlocks {
		total += len(b.Models)
	}
	out := make([]any, 0, total)
	for _, b := range ModelBlocks {
		out = append(out, b.Models...)
	}
	return out
}
