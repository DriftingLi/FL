// 论坛域（CONTEXT.md「论坛」）。
package model

import "time"

// ===== 24. 论坛模块 =====

// ForumAuthor 论坛作者信息（展示名为昵称）。
// 跨域共享：论坛域与打卡域都发它，留在任一域包都会让另一域反向 import ⇒ 按 ADR-0070 波 2a 贴着论坛实体放 model。
type ForumAuthor struct {
	UserID    int    `json:"user_id"`
	Username  string `json:"username"`
	AvatarURL string `json:"avatar_url"`
}

// DisplayName 返回论坛展示名（昵称）。
func (a ForumAuthor) DisplayName() string {
	return a.Username
}

// ForumTopic 论坛主题。
//
// 两个正交维度中，chapter_id 只服务讨论帖：
//   - category=discussion + chapter_id IS NULL = 综合讨论区
//   - category=discussion + chapter_id 非空    = 章节讨论区
//   - category=question   + chapter_id IS NULL = 全局问答
//   - category=question   + chapter_id 非空    = 非法组合
//
// ⚠️ 判类别看 category，判区域看 chapter_id，两者不可互相替代：scope=general 的定义
// 就是 chapter_id IS NULL，而问答帖的 chapter_id 同样为 NULL，故列表查询必须让
// category 与 scope 共存在同一条 WHERE 里，否则问答帖会整片灌进讨论 Tab。
//
// ⚠️ 上述非法组合在数据库层由 CHECK 兜底，但这些约束**只存在于迁移 SQL（000005 / 000026 / 000027）**：
// 测试库由 AutoMigrate 建表、不执行 migrations/，因此这些 CHECK（值域 chk_forum_topics_category、
// 非法组合 chk_forum_topics_question_no_chapter、已采纳只能是问答帖、经验蕴含精选）
// 契约测试都覆盖不到。**迁移约束的守护在 Postgres adapter 契约测试里**（DATABASE_URL 存在时执行），
// 别误以为 SQLite 契约测试守住了它们。
// 行为层由 service 的校验守住：非法意图 400、问答帖带 chapter_id>0 返回 400、经验帖必须先取消认定才能撤精。
//
// 字段约定（ADR-0040）：**意图** Category 由学员自述（discussion|question）；
// **认定** IsFeatured / IsExperience 由管理端授予，与 accepted_reply_id 派生的问答两态正交，互不影响。
// IsExperience 蕴含 IsFeatured（经验区是精选的子集）。
type ForumTopic struct {
	ID        int64  `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	ChapterID *int   `gorm:"column:chapter_id" json:"chapter_id,omitempty"`
	Category  string `gorm:"column:category;not null;default:discussion" json:"category"` // 意图：'discussion' | 'question'（ADR-0040）
	UserID    int    `gorm:"column:user_id" json:"user_id"`
	Title     string `gorm:"column:title" json:"title"`
	Content   string `gorm:"column:content" json:"content"`
	// ContentFormat 正文格式声明（ADR-0044）：text=纯文本 / markdown=受限 Markdown 子集。
	// 作者自述；缺省 text（service 把空串归一为 text，故列 NOT NULL）。
	ContentFormat string `gorm:"column:content_format;not null;default:text" json:"content_format"`
	// IPProvince / IPCity 发布那一刻的 IP 属地快照（ADR-0045）：省/州 与 市。
	// 空串 = 无属地（内网 / 保留地址 / 库无该段 / 存量行）。**只在首次发布时写入**，
	// 编辑路径不写——属地是发布那一刻的事实，不是用户资料。
	IPProvince      string     `gorm:"column:ip_province;not null;default:''" json:"ip_province"`
	IPCity          string     `gorm:"column:ip_city;not null;default:''" json:"ip_city"`
	Images          JSONB      `gorm:"column:images;type:jsonb" json:"images"`
	ViewCount       int        `gorm:"column:view_count;default:0" json:"view_count"`
	ReplyCount      int        `gorm:"column:reply_count;default:0" json:"reply_count"`
	LikesCount      int        `gorm:"column:likes_count;default:0" json:"likes_count"`
	AcceptedReplyID *int64     `gorm:"column:accepted_reply_id" json:"accepted_reply_id,omitempty"`
	SolvedAt        *time.Time `gorm:"column:solved_at" json:"solved_at,omitempty"`
	LastReplyAt     *time.Time `gorm:"column:last_reply_at" json:"last_reply_at"`
	IsFeatured      bool       `gorm:"column:is_featured;not null;default:false" json:"is_featured"`
	IsExperience    bool       `gorm:"column:is_experience;not null;default:false" json:"is_experience"`
	CreatedAt       time.Time  `gorm:"column:created_at" json:"created_at"`
	UpdatedAt       time.Time  `gorm:"column:updated_at" json:"updated_at"`
}

func (ForumTopic) TableName() string { return "forum_topics" }

// ForumReply 论坛回复。
type ForumReply struct {
	ID       int64  `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	TopicID  int64  `gorm:"column:topic_id" json:"topic_id"`
	UserID   int    `gorm:"column:user_id" json:"user_id"`
	ParentID *int64 `gorm:"column:parent_id" json:"parent_id,omitempty"`
	Content  string `gorm:"column:content" json:"content"`
	// ContentFormat 正文格式声明（ADR-0044），与 ForumTopic 同口径。
	ContentFormat string `gorm:"column:content_format;not null;default:text" json:"content_format"`
	// IPProvince / IPCity 发布那一刻的属地快照（ADR-0045），与 ForumTopic 同口径。
	IPProvince string    `gorm:"column:ip_province;not null;default:''" json:"ip_province"`
	IPCity     string    `gorm:"column:ip_city;not null;default:''" json:"ip_city"`
	Images     JSONB     `gorm:"column:images;type:jsonb" json:"images"`
	LikesCount int       `gorm:"column:likes_count;default:0" json:"likes_count"`
	CreatedAt  time.Time `gorm:"column:created_at" json:"created_at"`
}

func (ForumReply) TableName() string { return "forum_replies" }

// ForumMention 回复里的 @ 提及事实（#2972，父票 #2968 补充裁定）。
//
// 一条回复 @ 一个参与者落一行。正文保持作者写入的「@昵称 」文字，本表只固化「提到谁」，
// 通知去重、撤回清理与「提及我的」聚合都按本表；渲染可点与按 id 现查当前昵称在 #3049 落地。
// user_id 是唯一权威——服务端不解析正文文本（昵称可含空格、显示名可能 ≠ username，
// 按文本解析必失配），只校验提交的 id ⊆ 本帖参与者后落表。
// MentionedUsername 是**写入那一刻**的昵称快照（#3049）：用户之后改名，正文里的 @旧名
// 仍能按快照匹配到同一个人；渲染显示当前昵称。存量行空串 = 无快照，客户端退化按当前昵称匹配。
type ForumMention struct {
	ID                int64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	ReplyID           int64     `gorm:"column:reply_id" json:"reply_id"`
	TopicID           int64     `gorm:"column:topic_id" json:"topic_id"`
	MentionedUserID   int       `gorm:"column:mentioned_user_id" json:"mentioned_user_id"`
	MentionedUsername string    `gorm:"column:mentioned_username" json:"mentioned_username"`
	CreatedAt         time.Time `gorm:"column:created_at" json:"created_at"`
}

func (ForumMention) TableName() string { return "forum_mentions" }

// ForumTopicLike 论坛主题点赞（topic_id+user_id 唯一约束保证幂等，ADR-0018）。
type ForumTopicLike struct {
	ID        int64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	TopicID   int64     `gorm:"column:topic_id" json:"topic_id"`
	UserID    int       `gorm:"column:user_id" json:"user_id"`
	CreatedAt time.Time `gorm:"column:created_at" json:"created_at"`
}

func (ForumTopicLike) TableName() string { return "forum_topic_like" }

// ForumCheckIn 每日打卡记录（user_id + check_date 唯一，Asia/Shanghai 自然日，spec #268）。
type ForumCheckIn struct {
	UserID    int       `gorm:"column:user_id;primaryKey" json:"user_id"`
	CheckDate time.Time `gorm:"column:check_date;primaryKey;type:date" json:"check_date"`
	CreatedAt time.Time `gorm:"column:created_at" json:"created_at"`
}

func (ForumCheckIn) TableName() string { return "forum_checkin" }

// ForumReplyLike 评论点赞（reply_id+user_id 唯一，与 ForumTopicLike 同构，spec #268）。
type ForumReplyLike struct {
	ID        int64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	ReplyID   int64     `gorm:"column:reply_id" json:"reply_id"`
	UserID    int       `gorm:"column:user_id" json:"user_id"`
	CreatedAt time.Time `gorm:"column:created_at" json:"created_at"`
}

func (ForumReplyLike) TableName() string { return "forum_reply_like" }

// ForumTopicView 用户帖子浏览去重（每日每帖一次，排除自帖，用于 daily_browse）
type ForumTopicView struct {
	UserID   int       `gorm:"column:user_id;primaryKey" json:"user_id"`
	TopicID  int64     `gorm:"column:topic_id;primaryKey" json:"topic_id"`
	ViewedAt time.Time `gorm:"column:viewed_at" json:"viewed_at"`
	ViewDate string    `gorm:"column:view_date;primaryKey;type:date" json:"view_date"`
}

func (ForumTopicView) TableName() string { return "forum_topic_views" }

// ForumReport 论坛举报：topic_id 与 reply_id 二选一；status 0 待处理 / 1 已处理（ADR-0018）。
type ForumReport struct {
	ID         int64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	ReporterID int       `gorm:"column:reporter_id" json:"reporter_id"`
	TopicID    *int64    `gorm:"column:topic_id" json:"topic_id,omitempty"`
	ReplyID    *int64    `gorm:"column:reply_id" json:"reply_id,omitempty"`
	Reason     string    `gorm:"column:reason" json:"reason"`
	Status     int16     `gorm:"column:status;default:0" json:"status"`
	CreatedAt  time.Time `gorm:"column:created_at" json:"created_at"`
}

func (ForumReport) TableName() string { return "forum_report" }
