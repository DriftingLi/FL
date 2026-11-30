// Package model 定义全部 GORM 数据模型，与 migrations/000001_init.up.sql 一一对应。
// 按领域词汇表（CONTEXT.md）分文件：common（共用件）/ account / training /
// question（题库练习）/ forum / recruiting / points / contribution / ai / notification（ADR-0027 C3）。
package model

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"time"
)

// JSONB 是 PostgreSQL JSONB 字段的 Go 映射，支持任意 JSON 值。
type JSONB json.RawMessage

// Scan 实现 sql.Scanner。
func (j *JSONB) Scan(value any) error {
	if value == nil {
		*j = nil
		return nil
	}
	switch v := value.(type) {
	case []byte:
		*j = append((*j)[:0], v...)
		return nil
	case string:
		*j = JSONB(v)
		return nil
	}
	return errors.New("JSONB.Scan: 不支持的类型")
}

// Value 实现 driver.Valuer。
func (j JSONB) Value() (driver.Value, error) {
	if len(j) == 0 {
		return nil, nil
	}
	return []byte(j), nil
}

// MarshalJSON 实现 json.Marshaler。
func (j JSONB) MarshalJSON() ([]byte, error) {
	if len(j) == 0 {
		return []byte("null"), nil
	}
	return []byte(j), nil
}

// UnmarshalJSON 实现 json.Unmarshaler。
func (j *JSONB) UnmarshalJSON(data []byte) error {
	if j == nil {
		return errors.New("JSONB.UnmarshalJSON: 指针为空")
	}
	*j = append((*j)[:0], data...)
	return nil
}

// ===== 19. 异步任务 =====

type AsyncTask struct {
	ID        int       `gorm:"column:id;primaryKey" json:"id"`
	TaskType  string    `gorm:"column:task_type" json:"task_type"`
	Status    string    `gorm:"column:status;default:pending" json:"status"`
	Payload   JSONB     `gorm:"column:payload;type:jsonb" json:"payload,omitempty"`
	Result    JSONB     `gorm:"column:result;type:jsonb" json:"result,omitempty"`
	Error     string    `gorm:"column:error" json:"error"`
	CreatedAt time.Time `gorm:"column:created_at" json:"created_at"`
	UpdatedAt time.Time `gorm:"column:updated_at" json:"updated_at"`
}

func (AsyncTask) TableName() string { return "async_task" }

// ===== 20. 内容精选（公司动态 / 行业新闻 等） =====

type FeaturedContent struct {
	ContentID  int    `gorm:"column:content_id;primaryKey" json:"content_id"`
	Title      string `gorm:"column:title" json:"title"`
	Summary    string `gorm:"column:summary" json:"summary"`
	CoverImage string `gorm:"column:cover_image" json:"cover_image"`
	Content    string `gorm:"column:content" json:"content"`
	// ContentType 正文形态（2026-11）：markdown = 编辑器正文；docx = 导入的原始 Word 文件，正文改看 DocxURL。
	ContentType string `gorm:"column:content_type;default:markdown" json:"content_type"`
	// DocxURL 原始 .docx 文件的访问 URL（仅 content_type=docx 时非空，存 featured/docx/ 子目录）。
	DocxURL     string     `gorm:"column:docx_url" json:"docx_url"`
	Category    string     `gorm:"column:category;default:industry" json:"category"`
	Language    string     `gorm:"column:language;default:zh" json:"language"`
	Source      string     `gorm:"column:source" json:"source"`
	Status      int16      `gorm:"column:status;default:0" json:"status"`
	ViewCount   int        `gorm:"column:view_count;default:0" json:"view_count"`
	SortOrder   int        `gorm:"column:sort_order;default:0" json:"sort_order"`
	PublishedAt *time.Time `gorm:"column:published_at" json:"published_at,omitempty"`
	// ScheduledAt 定时发布时间（#1748）：仅草稿态（status=0）有效，到点由守护落成已发布并清空。
	ScheduledAt *time.Time `gorm:"column:scheduled_at" json:"scheduled_at,omitempty"`
	CreatedAt   time.Time  `gorm:"column:created_at" json:"created_at"`
	UpdatedAt   time.Time  `gorm:"column:updated_at" json:"updated_at"`
}

func (FeaturedContent) TableName() string { return "featured_content" }

// FeaturedDocxConversion docx 正文块转换状态（#2976 / ADR-0114）：键是 docx 原文 URL。
// 每次上传生成不可变的新 URL，转换是「这个文件」的函数；而上传发生在文章建行之前，
// 状态若挂在 featured_content 上就得在上传处凭空造一行，且两份状态会各自漂移。
type FeaturedDocxConversion struct {
	DocxURL string `gorm:"column:docx_url;primaryKey" json:"docx_url"`
	// Status 转换状态：pending 转换中 / ready 已就绪 / failed 失败（原因见 Error）。
	Status string `gorm:"column:status;default:pending" json:"status"`
	Error  string `gorm:"column:error" json:"error"`
	// Blocks 正文块载体 {version,blocks}（已把图片 src 回填成公开 URL，不再含 base64）。
	Blocks JSONB `gorm:"column:blocks;type:jsonb" json:"blocks,omitempty"`
	// Media 本次转换落盘的图片公开 URL（重转与删除清理用）。
	Media JSONB `gorm:"column:media;type:jsonb;default:'[]'" json:"media,omitempty"`
	// AttemptedAt 最近一次转换尝试时间（失败时也更新，作者据此看出「多久没成」）。
	AttemptedAt *time.Time `gorm:"column:attempted_at" json:"attempted_at,omitempty"`
	CreatedAt   time.Time  `gorm:"column:created_at" json:"created_at"`
	UpdatedAt   time.Time  `gorm:"column:updated_at" json:"updated_at"`
}

func (FeaturedDocxConversion) TableName() string { return "featured_docx_conversion" }

// ===== 21. 系统设置 =====

// SystemSetting 系统设置表（key-value 结构，承载 AI 等模块的动态配置）。
type SystemSetting struct {
	Key         string    `gorm:"column:key;primaryKey" json:"key"`
	Value       string    `gorm:"column:value" json:"value"`
	Description string    `gorm:"column:description" json:"description"`
	UpdatedAt   time.Time `gorm:"column:updated_at" json:"updated_at"`
}

func (SystemSetting) TableName() string { return "system_settings" }

// ===== 通用收藏（ADR-0018）=====

// Favorite 通用收藏：target_type + target_id 多态定位
// （course/chapter/question/featured/topic/job，ADR-0018；user+type+id 唯一）。
type Favorite struct {
	FavoriteID int64     `gorm:"column:favorite_id;primaryKey;autoIncrement" json:"favorite_id"`
	UserID     int       `gorm:"column:user_id" json:"user_id"`
	TargetType string    `gorm:"column:target_type;size:20" json:"target_type"`
	TargetID   int       `gorm:"column:target_id" json:"target_id"`
	CreatedAt  time.Time `gorm:"column:created_at" json:"created_at"`
}

func (Favorite) TableName() string { return "favorite" }
