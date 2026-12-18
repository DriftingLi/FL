package api

import (
	"context"
	"forklift-training/internal/portalshowcase"
	"os"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/admin"
	"forklift-training/internal/aiassistant"
	"forklift-training/internal/audit"
	"forklift-training/internal/auth"
	"forklift-training/internal/captcha"
	"forklift-training/internal/checkin"
	"forklift-training/internal/clock"
	"forklift-training/internal/config"
	"forklift-training/internal/contribution"
	"forklift-training/internal/core"
	"forklift-training/internal/course"
	"forklift-training/internal/daemon"
	"forklift-training/internal/faq"
	"forklift-training/internal/favorite"
	"forklift-training/internal/featured"
	"forklift-training/internal/feedback"
	"forklift-training/internal/filestore"
	"forklift-training/internal/forum"
	"forklift-training/internal/inspection"
	"forklift-training/internal/job"
	"forklift-training/internal/kv"
	"forklift-training/internal/material"
	"forklift-training/internal/middleware"
	"forklift-training/internal/mockexam"
	"forklift-training/internal/note"
	"forklift-training/internal/notification"
	"forklift-training/internal/points"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/practicemode"
	"forklift-training/internal/questionbank"
	"forklift-training/internal/questioninteraction"
	"forklift-training/internal/realexam"
	"forklift-training/internal/recruit"
	"forklift-training/internal/resume"
	"forklift-training/internal/search"
	"forklift-training/internal/security"
	"forklift-training/internal/storage"
	"forklift-training/internal/student"
	"forklift-training/internal/training"
	"forklift-training/internal/tutor"
	"forklift-training/internal/tutorfile"
	"forklift-training/internal/valuation"
	"forklift-training/internal/wrongquestion"
)

// RouterDeps 聚合蓝图注册所需的横切依赖（Session/DB/Logger）。
// Register*Routes 统一收 RouterDeps 替代逐处重复传 sess *security.Session；
// 业务 service 仍按需注入（不吞整个 Deps），保留 ADR-0009 按需注入精神。
type RouterDeps struct {
	Session *security.Session
	DB      *gorm.DB
	Logger  *zap.Logger
	// CredentialScope 证件作用域解析器（ADR-0047 §4）：受作用域端点用它解析「本次请求按哪个
	// 证件过滤」，事实源在服务端（用户当前证件），客户端漏传不再静默返回全量。
	CredentialScope middleware.CredentialResolver
}

// Deps 是后端 service 装配根：全部 service 在此构建一次，经 NewRouter 注入各蓝图注册。
// 蓝图注册函数不再自行构造 service，实例归属唯一（对应 spec #75 D9）。
type Deps struct {
	Cfg     *config.Config
	DB      *gorm.DB
	Storage storage.Storage
	Logger  *zap.Logger
	Session *security.Session
	// KV 带 TTL 的临时 KV（#2109：验证码 / 图形码 / 黑名单共用），过期清扫守护读它。
	KV *kv.Store
	// HealthProbe 健康检查的依赖探针（#2109：从探 Redis 改探数据库）。
	// 只交出「能不能连通」这个事实，不把库句柄漏给 api 层（ADR-0056 §3）。
	HealthProbe func(context.Context) error

	AuthSvc         *auth.Service
	CodeSvc         *auth.VerifyCodeService
	EmailCh         auth.CodeChannel
	PhoneCh         auth.CodeChannel
	CaptchaSvc      *captcha.Service
	WechatAuthSvc   *auth.WechatService
	FileSvc         *filestore.FileStore
	SlideRenderer   *course.SlideRenderer
	NotificationSvc *notification.Service
	ReviewSvc       *auth.ProfileReviewService
	AuditSvc        *audit.Service
	AIConfigSvc     *aiassistant.ConfigService
	AIModelPort     aiassistant.ModelPort
	ContentGenSvc   *core.ContentGenerateService
	ExportStore     valuation.ExportStore

	portalInquiryMailer core.MailSender
	showcases           *portalshowcase.Service
	portalProductSvc    *portalproduct.Service

	CourseSvc            *course.Service
	AdminSvc             *admin.Service
	AdminCourseSvc       *course.AdminService
	ForumSvc             *forum.Service
	ForumModSvc          *forum.ModerationService
	CheckInSvc           *checkin.Service
	ForumImageSvc        *forum.ImageService
	FeaturedSvc          *featured.Service
	FavoriteSvc          *favorite.Service
	SearchSvc            *search.Service
	MaterialSvc          *material.Service
	ExportSvc            *valuation.ExportService
	StudentSvc           *student.Service
	QuestionBankSvc      *questionbank.Service
	PracticeModeSvc      *practicemode.Service
	MockExamSvc          *mockexam.Service
	RealExamSvc          *realexam.Service
	TutorSvc             *tutor.Service
	TutorFileSvc         *tutorfile.Service
	WrongQuestionSvc     *wrongquestion.Service
	TrainingCatalogSvc   *training.Service
	AIAssistantSvc       *aiassistant.Service
	DiagnosisProxySvc    *aiassistant.DiagnosisProxyService
	DiagnosisCatalogSvc  *aiassistant.DiagnosisCatalogService
	QuestionCommentSvc   *questioninteraction.Service
	NoteSvc              *note.Service
	QuestionKnowledgeSvc *questioninteraction.KnowledgeService
	FaqSvc               *faq.Service
	FeedbackSvc          *feedback.Service
	PointsSvc            *points.Service
	JobCardSvc           *resume.Service
	ResumePDFRenderer    *resume.PDFRenderer
	RecruitSvc           *recruit.Service
	ContactSvc           *core.ContactService
	JobPostingSvc        *job.Service
	JobApplicationSvc    *job.ApplicationService
	JobReportSvc         *job.ReportService
	InspectionSvc        *inspection.Service
	ContributionSvc      *contribution.Service

	// Daemons 进程内周期守护的**登记表**（ADR-0061 §1）：NewDeps 声明，cmd/server 经 daemon.StartAll 启动。
	// 登记 ≠ 启动——契约测试构造 Deps 时不会拉起任何 goroutine，而漏登记会被 daemons_contract_test.go 判红。
	// 口径：只有「跨服务、需要独立周期」的守护入表；middleware 自己构造时装配的（rate-limit-cleanup）不入表，
	// 它的生命周期属于该组件，摘出来反而更容易漏。
	Daemons []daemon.Task
}

// NewDeps 构建全部 service 单实例。进程启动早期由 main 调用一次。
//
// 装配顺序 = **core（横切单例）→ 各域 provider（一域一个文件）→ 守护登记 → 后置装配**。
// 各域 provider 只写「自己那几个 service」，横切单例一律从 coreSingletons 取（providers_core.go），
// 于是「全进程只有一份的东西」与「某域自己的东西」在文件层面就分得开。
// exportStore 经 ExportStore seam 注入（生产为估值模块 pgx adapter）。
func NewDeps(cfg *config.Config, db *gorm.DB, st storage.Storage, logger *zap.Logger, exportStore valuation.ExportStore) *Deps {
	shared := provideCore(cfg, db, st, logger, exportStore)

	d := &Deps{
		Cfg:     cfg,
		DB:      db,
		Storage: st,
		Logger:  logger,
		Session: shared.sess,
		KV:      shared.kv,
		// 横切单例在 Deps 上的投影（路由装配与蓝图注册直接读这几个字段）
		FileSvc:         shared.fileSvc,
		SlideRenderer:   shared.slideRenderer,
		NotificationSvc: shared.notifSvc,
	}
	if cfg.SMTP.Host != "" && cfg.SMTP.From != "" {
		d.portalInquiryMailer = shared.mailSender
	}

	// 健康探针：只 Ping 不读表。api 层拿到的是一枚函数，不是 *gorm.DB（ADR-0056 §3）。
	d.HealthProbe = func(ctx context.Context) error {
		sqlDB, err := db.DB()
		if err != nil {
			return err
		}
		return sqlDB.PingContext(ctx)
	}

	// 各域装配：一行一域，顺序即依赖序（域之间只经 core 的共享单例交互）。
	provideAuth(shared, d)
	provideAI(shared, d)
	d.portalProductSvc = portalproduct.New(db, d.FileSvc)
	d.showcases = portalshowcase.New(db, d.portalProductSvc, os.Getenv("PORTAL_MEDIA_DIR"))
	if err := d.showcases.PrivateStaging(context.Background()); err != nil {
		logger.Warn("私有分片存储初始化失败，使用本地暂存", zap.Error(err))
	}
	provideForum(shared, d)
	provideTraining(shared, d)
	provideExam(shared, d)
	provideJobs(shared, d)
	provideContribution(shared, d)

	// 守护登记（ADR-0061 §1）：加守护 = 往这张表加一条，不需要在 cmd/server 里再手写一次 start。
	// 闭包读 d 上的 service 字段（此刻已构造完），故登记排在各域装配之后。
	d.Daemons = []daemon.Task{
		{Name: "portal-media", Interval: 3 * time.Second, Run: func(ctx context.Context) {
			if err := d.showcases.RunMedia(ctx); err != nil {
				logger.Warn("媒体处理失败", zap.Error(err))
			}
		}},
		{Name: "portal-showcase-translation", Interval: 3 * time.Second, Run: func(ctx context.Context) {
			if err := d.showcases.Translate(ctx, d.AIModelPort); err != nil {
				logger.Warn("官网内容翻译失败", zap.Error(err))
			}
		}},
		{Name: "portal-product-translation", Interval: 3 * time.Second, Run: func(ctx context.Context) {
			d.portalProductSvc.RunTranslations(ctx, d.AIModelPort, logger)
		}},
		// 官网产品媒体回收（#portal-media）：过期导入批次 + 孤儿媒体行/对象 + 前缀差集。
		// 6 小时与本仓其它差集清理同节奏；空引用集/查询失败整轮放弃，单条失败下轮重试。
		{Name: "portal-product-media-cleanup", Interval: 6 * time.Hour, Run: func(ctx context.Context) {
			report, err := d.portalProductSvc.CleanupMedia(ctx, portalproduct.CleanupOptions{Write: true})
			if err != nil {
				logger.Warn("官网产品图片回收未全部完成", zap.Error(err))
			}
			if report.ExpiredBatchesRemoved > 0 || report.OrphanMediaRowsRemoved > 0 || report.PrefixObjectsRemoved > 0 {
				logger.Info("官网产品图片回收完成",
					zap.Int("expired_batches", report.ExpiredBatchesRemoved),
					zap.Int("orphan_media", report.OrphanMediaRowsRemoved),
					zap.Int("prefix_objects", report.PrefixObjectsRemoved),
					zap.Int("failures", report.DeleteFailures))
			}
		}},
		// 两个悬空文件清理都是 6 小时差集扫描（算法在各 service 里，这里只声明节奏）。
		{Name: "forum-image-cleanup", Interval: 6 * time.Hour, Run: func(ctx context.Context) {
			if cleaned := d.ForumImageSvc.CleanupOrphans(ctx); cleaned > 0 {
				logger.Info("论坛悬空图片清理完成", zap.Int("cleaned", cleaned))
			}
		}},
		{Name: "contribution-file-cleanup", Interval: 6 * time.Hour, Run: func(ctx context.Context) {
			if cleaned := d.ContributionSvc.CleanupOrphanFiles(ctx); cleaned > 0 {
				logger.Info("投稿悬空文件清理完成", zap.Int("cleaned", cleaned))
			}
		}},
		// 导师文件库真孤儿清理（#2495 / spec B4）：complete 后落行失败的残件沿 orphan_sweep 24h 口径回收；
		// 库内有文件行的对象永不在差集里，不静默删。
		{Name: "tutor-file-cleanup", Interval: 6 * time.Hour, Run: func(ctx context.Context) {
			if cleaned := d.TutorFileSvc.CleanupOrphanFiles(ctx); cleaned > 0 {
				logger.Info("导师文件库孤儿清理完成", zap.Int("cleaned", cleaned))
			}
		}},
		// 分片上传会话 7 天自动 abort（#2495 / spec A3，R2 lifecycle 同口径）：
		// 1 小时轮询对 7 天窗口纯属精度余量，清理失败下一轮重试。
		{Name: "tutor-upload-session-expire", Interval: time.Hour, Run: func(ctx context.Context) {
			if cleaned, err := d.TutorFileSvc.SweepStaleSessions(ctx, clock.Now()); err != nil {
				logger.Warn("导师上传会话过期清理失败", zap.Error(err))
			} else if cleaned > 0 {
				logger.Info("导师上传会话过期清理完成", zap.Int("cleaned", cleaned))
			}
		}},
		// 联系方式交换的裁决窗口收敛（#1197）：把窗口已闭却仍挂 pending 的行落为 expired。
		// 1 小时对 14 天窗口纯属精度余量；正在重试的企业由 Create 的定向落态当场兜住，
		// 本守护只负责没人再触碰的那些行。
		{Name: "contact-request-expire", Interval: time.Hour, Run: func(ctx context.Context) {
			if _, err := d.ContactSvc.ExpirePending(clock.Now()); err != nil {
				logger.Warn("contact expire 失败", zap.Error(err))
			}
		}},
		// 临时 KV 的过期清扫（#2109）：读路径自带 expires_at > ? ，清扫只负责别让表无限长大。
		// 5 分钟对「验证码 5 分钟 / 图形码 2 分钟 / 黑名单 7 天」这种量级纯属精度余量。
		{Name: "kv-expired-sweep", Interval: 5 * time.Minute, Run: func(ctx context.Context) {
			n, err := d.KV.Sweep(ctx, 1000)
			if err != nil {
				logger.Warn("ephemeral_kv 过期清扫失败", zap.Error(err))
				return
			}
			if n > 0 {
				logger.Info("ephemeral_kv 过期清扫完成", zap.Int64("deleted", n))
			}
		}},
		// 内容精选的定时发布（#1748）：每分钟把已到点的排期落成已发布。精度就是 1 分钟 ——
		// 「分钟级」是已与产品确认的口径（门户侧另有缓存，不承诺秒级）。守护停摆不丢排期：
		// 下一轮按 scheduled_at <= now 全量补发，重复执行 / 多实例由 status = 0 的条件兜住。
		{Name: "featured-scheduled-publish", Interval: time.Minute, Run: func(ctx context.Context) {
			published, err := d.FeaturedSvc.PublishDueScheduled(ctx, clock.Now())
			if err != nil {
				logger.Warn("内容精选定时发布失败", zap.Error(err))
				return
			}
			if published > 0 { // 0 条不写日志，避免每分钟一条噪音
				logger.Info("内容精选定时发布完成", zap.Int64("published", published))
			}
		}},
	}

	// 投递通知与联系方式交换共用邮件单点（spec #449 决定 15）
	if d.JobApplicationSvc != nil && shared.mailSender != nil {
		d.JobApplicationSvc.SetMailer(shared.mailSender)
	}
	if d.JobReportSvc != nil && shared.mailSender != nil {
		d.JobReportSvc.SetMailer(shared.mailSender)
	}
	return d
}

// StartDaemons 启动本装配根登记的全部守护（ADR-0061 §1）。
// 登记与启动收在同一个方法上，「表里有、却没起」因此可被测试问到（daemons_contract_test.go）；
// opts 透传给 Runner，测试用它换掉真时钟。
func (d *Deps) StartDaemons(ctx context.Context, opts ...daemon.RunnerOption) []*daemon.Runner {
	return daemon.StartAll(ctx, d.Logger, d.Daemons, opts...)
}

// RouterDeps 投影当前装配根的横切依赖，供 NewRouter 传给各蓝图注册（单一装配点）。
func (d *Deps) RouterDeps() RouterDeps {
	return RouterDeps{Session: d.Session, DB: d.DB, Logger: d.Logger,
		CredentialScope: d.TrainingCatalogSvc,
	}
}
