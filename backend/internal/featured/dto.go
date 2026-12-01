// Package featured 内容精选 typed surface。
// **响应** DTO 的 JSON 字段声明按 key 字母序排列，与旧 map 字典序列化的字节序保持一致（ADR-0009）；
// 入参结构体不在此列（它们按表单顺序写，重排只会制造无关 diff）。
package featured

import (
	"bytes"
	"encoding/json"
	"time"

	"forklift-training/internal/model"
	"forklift-training/internal/timefmt"
)

// FeaturedContentDTO 精选内容列表项（不含正文）。
type FeaturedContentDTO struct {
	Category      string  `json:"category"`
	CategoryLabel string  `json:"category_label"`
	ContentID     int     `json:"content_id"`
	CoverImage    string  `json:"cover_image"`
	CreatedAt     string  `json:"created_at"`
	Language      string  `json:"language"`
	PublishedAt   *string `json:"published_at" extensions:"x-nullable"`
	SortOrder     int     `json:"sort_order"`
	Source        string  `json:"source"`
	Status        int16   `json:"status"`
	Summary       string  `json:"summary"`
	Title         string  `json:"title"`
	UpdatedAt     string  `json:"updated_at"`
	ViewCount     int     `json:"view_count"`
}

// DocxBlockArray 正文块数组的原始 JSON。
//
// 包一层只为一件事：swag 解析不了 json.RawMessage，而 swaggertype 需要字段上有具体类型
// （同 backend/internal/resume/service.go 的 JSONArray 手法）。解析保持「原样透传」——
// 契约要求消费端跳过不认识的块类型，服务端就不该按已知形状重排它。
type DocxBlockArray []byte

// MarshalJSON 原样输出块数组；空值输出 null（与「没有正文块」同义）。
func (a DocxBlockArray) MarshalJSON() ([]byte, error) {
	if len(a) == 0 {
		return []byte("null"), nil
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, a); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// UnmarshalJSON 保存原始字节，不做结构解析。
func (a *DocxBlockArray) UnmarshalJSON(data []byte) error {
	if a == nil {
		return nil
	}
	*a = append((*a)[:0], data...)
	return nil
}

// DocxBlocks 转换产物正文块（契约见 docs/design/2975-docx正文块契约.md）。
type DocxBlocks struct {
	Version int            `json:"version"`
	Blocks  DocxBlockArray `json:"blocks" swaggertype:"array,object" nullability:"nonnil"`
}

// FeaturedContentDetailDTO 公开详情（列表项 + 正文 + 相关资讯 + 上/下一篇）。
// content_type / docx_url（2026-11）：docx 文章的正文不在 content 里，读者端凭这两个键
// 换成「下载原始 .docx 并用 docx-preview 渲染」。
type FeaturedContentDetailDTO struct {
	Category          string               `json:"category"`
	CategoryLabel     string               `json:"category_label"`
	Content           string               `json:"content"`
	ContentID         int                  `json:"content_id"`
	ContentType       string               `json:"content_type"`
	CoverImage        string               `json:"cover_image"`
	CreatedAt         string               `json:"created_at"`
	Language          string               `json:"language"`
	DocxBlocks        *DocxBlocks          `json:"docx_blocks" extensions:"x-nullable"`
	DocxConvertStatus string               `json:"docx_convert_status"`
	DocxURL           string               `json:"docx_url"`
	Next              *FeaturedNavDTO      `json:"next"`
	Prev              *FeaturedNavDTO      `json:"prev"`
	PublishedAt       *string              `json:"published_at" extensions:"x-nullable"`
	Related           []FeaturedContentDTO `json:"related" nullability:"nonnil"`
	SortOrder         int                  `json:"sort_order"`
	Source            string               `json:"source"`
	Status            int16                `json:"status"`
	Summary           string               `json:"summary"`
	Title             string               `json:"title"`
	UpdatedAt         string               `json:"updated_at"`
	ViewCount         int                  `json:"view_count"`
}

// FeaturedContentAdminDetailDTO 管理端详情（列表项 + 正文，无相关资讯与导航）。
// scheduled_at（#1748）：排期时间，仅「定时中」非空；编辑器靠它区分「定时」与「草稿」。
type FeaturedContentAdminDetailDTO struct {
	Category               string      `json:"category"`
	CategoryLabel          string      `json:"category_label"`
	Content                string      `json:"content"`
	ContentID              int         `json:"content_id"`
	ContentType            string      `json:"content_type"`
	CoverImage             string      `json:"cover_image"`
	CreatedAt              string      `json:"created_at"`
	Language               string      `json:"language"`
	DocxBlocks             *DocxBlocks `json:"docx_blocks" extensions:"x-nullable"`
	DocxConvertAttemptedAt *string     `json:"docx_convert_attempted_at" extensions:"x-nullable"`
	DocxConvertError       string      `json:"docx_convert_error"`
	DocxConvertStatus      string      `json:"docx_convert_status"`
	DocxURL                string      `json:"docx_url"`
	PublishedAt            *string     `json:"published_at" extensions:"x-nullable"`
	ScheduledAt            *string     `json:"scheduled_at" extensions:"x-nullable"`
	SortOrder              int         `json:"sort_order"`
	Source                 string      `json:"source"`
	Status                 int16       `json:"status"`
	Summary                string      `json:"summary"`
	Title                  string      `json:"title"`
	UpdatedAt              string      `json:"updated_at"`
	ViewCount              int         `json:"view_count"`
}

// FeaturedContentAdminListDTO 管理端列表项（#1748）。
//
// 为什么另起一份而不是给公开的 FeaturedContentDTO 加一列：公开列表只发已发布内容，
// scheduled_at 在那里恒为 null —— 那是「公开接口零变更」这条承诺上的一个多余键。
// 管理端要它（三态徽标、排期时间列、state 过滤的结果自证），公开面不要它。
type FeaturedContentAdminListDTO struct {
	Category               string  `json:"category"`
	CategoryLabel          string  `json:"category_label"`
	ContentID              int     `json:"content_id"`
	ContentType            string  `json:"content_type"`
	CoverImage             string  `json:"cover_image"`
	CreatedAt              string  `json:"created_at"`
	Language               string  `json:"language"`
	DocxConvertAttemptedAt *string `json:"docx_convert_attempted_at" extensions:"x-nullable"`
	DocxConvertError       string  `json:"docx_convert_error"`
	DocxConvertStatus      string  `json:"docx_convert_status"`
	PublishedAt            *string `json:"published_at" extensions:"x-nullable"`
	ScheduledAt            *string `json:"scheduled_at" extensions:"x-nullable"`
	SortOrder              int     `json:"sort_order"`
	Source                 string  `json:"source"`
	Status                 int16   `json:"status"`
	Summary                string  `json:"summary"`
	Title                  string  `json:"title"`
	UpdatedAt              string  `json:"updated_at"`
	ViewCount              int     `json:"view_count"`
}

// FeaturedContentAdminPageResult 管理端列表分页结果（行形状见 FeaturedContentAdminListDTO）。
type FeaturedContentAdminPageResult struct {
	Items []FeaturedContentAdminListDTO `json:"items" nullability:"nonnil"`
	Page  int                           `json:"page"`
	Pages int                           `json:"pages"`
	Total int64                         `json:"total"`
}

// FeaturedNavDTO 上/下一篇导航。
type FeaturedNavDTO struct {
	Category      string  `json:"category"`
	CategoryLabel string  `json:"category_label"`
	ContentID     int     `json:"content_id"`
	Language      string  `json:"language"`
	PublishedAt   *string `json:"published_at"`
	Title         string  `json:"title"`
}

// FeaturedContentPageResult 内容精选分页结果。
type FeaturedContentPageResult struct {
	Items []FeaturedContentDTO `json:"items" nullability:"nonnil"`
	Page  int                  `json:"page"`
	Pages int                  `json:"pages"`
	Total int64                `json:"total"`
}

// FeaturedContentInput 创建内容精选入参。
// published_at（#1748）：可选发布时间，RFC3339；缺省 = 立即发布，空串 = 用当前时间。
// content_type / docx_url（2026-11）：省略 = markdown；docx 文章必须带 docx_url。
type FeaturedContentInput struct {
	Title       string  `json:"title"`
	Category    string  `json:"category"`
	Language    string  `json:"language"`
	Summary     string  `json:"summary"`
	CoverImage  string  `json:"cover_image"`
	Content     string  `json:"content"`
	ContentType string  `json:"content_type"`
	DocxURL     string  `json:"docx_url"`
	Source      string  `json:"source"`
	Status      *int16  `json:"status"`
	SortOrder   *int    `json:"sort_order"`
	PublishedAt *string `json:"published_at"`
}

// FeaturedContentUpdateInput 更新内容精选入参（指针区分「未携带」与「零值」）。
type FeaturedContentUpdateInput struct {
	Title       *string `json:"title"`
	Category    *string `json:"category"`
	Language    *string `json:"language"`
	Summary     *string `json:"summary"`
	CoverImage  *string `json:"cover_image"`
	Content     *string `json:"content"`
	ContentType *string `json:"content_type"`
	DocxURL     *string `json:"docx_url"`
	Source      *string `json:"source"`
	Status      *int16  `json:"status"`
	SortOrder   *int    `json:"sort_order"`
	PublishedAt *string `json:"published_at"`
}

// FeaturedAdminListQuery 管理端列表的过滤轴（入参不是响应，故不参与 DTO key 形状锁）。
//
// 为什么收成一个结构体而不是继续加位置参数：三条轴全是 string，位置参数在调用处读不出
// 「谁是谁」（`AdminList(1, 10, "", "", "", "failed")` 分不清是 state 还是转换状态），
// 加第四条轴时还会静默改掉所有调用点的语义。与 job.JobListParams 同一形态。
type FeaturedAdminListQuery struct {
	Category          string
	State             string
	Language          string
	DocxConvertStatus string
}

// FeaturedDocxUploadResult docx 上传结果（POST /admin/featured-content/upload-docx）。
//
// 不复用 Vditor 信封：那个信封是给编辑器内嵌图用的（code/msg/errFiles/succMap），
// 文档上传的消费者是本仓自己的类型切换表单，不是第三方编辑器。
type FeaturedDocxUploadResult struct {
	DocxConvertError  string `json:"docx_convert_error"`
	DocxConvertStatus string `json:"docx_convert_status"`
	DocxURL           string `json:"docx_url"`
	FileName          string `json:"file_name"`
	FileSize          int64  `json:"file_size"`
}

// FeaturedDeleteResult 删除结果。
type FeaturedDeleteResult struct {
	ContentID int `json:"content_id"`
}

// FeaturedReconvertItemDTO 重转的逐篇回执（#2980）。
//
// 单篇与批量共用：单篇就是「一条结果」的批量，前端不必为两个端点写两套解析。
// DocxConvertError 非空即这一篇没被触发（原因对作者可见），此时 DocxConvertStatus 为空。
type FeaturedReconvertItemDTO struct {
	ContentID         int    `json:"content_id"`
	DocxConvertStatus string `json:"docx_convert_status"`
	DocxConvertError  string `json:"docx_convert_error"`
}

// FeaturedReconvertResult 重转回执：逐篇一条，顺序与请求的 content_ids 一致（去重保序）。
// 整批的「成功几篇 / 失败几篇」由调用方从 Results 数出来，不再单列两个计数字段
// —— 同一个数在两处存在就会两处漂移。
type FeaturedReconvertResult struct {
	Results []FeaturedReconvertItemDTO `json:"results" nullability:"nonnil"`
}

// featuredDocxBlocks 把库里存的正文块 JSON 摊成响应形状；没有块时返回 nil。
func featuredDocxBlocks(raw model.JSONB) *DocxBlocks {
	if len(raw) == 0 {
		return nil
	}
	var stored struct {
		Version int             `json:"version"`
		Blocks  json.RawMessage `json:"blocks"`
	}
	if err := json.Unmarshal(raw, &stored); err != nil || len(stored.Blocks) == 0 {
		return nil
	}
	return &DocxBlocks{Version: stored.Version, Blocks: DocxBlockArray(stored.Blocks)}
}

func featuredDocxAttemptedAt(attemptedAt *time.Time) *string {
	if attemptedAt == nil {
		return nil
	}
	v := timefmt.FormatISO(*attemptedAt)
	return &v
}

func featuredPublishedAt(publishedAt *time.Time) *string {
	if publishedAt == nil {
		return nil
	}
	v := timefmt.FormatISO(*publishedAt)
	return &v
}

func featuredContentDTO(c *model.FeaturedContent) FeaturedContentDTO {
	return FeaturedContentDTO{
		Category:      c.Category,
		CategoryLabel: featuredCategoryLabel(c.Category, c.Language),
		ContentID:     c.ContentID,
		CoverImage:    c.CoverImage,
		CreatedAt:     timefmt.FormatISO(c.CreatedAt),
		Language:      c.Language,
		PublishedAt:   featuredPublishedAt(c.PublishedAt),
		SortOrder:     c.SortOrder,
		Source:        c.Source,
		Status:        c.Status,
		Summary:       c.Summary,
		Title:         c.Title,
		UpdatedAt:     timefmt.FormatISO(c.UpdatedAt),
		ViewCount:     c.ViewCount,
	}
}

func featuredContentDetailDTO(c *model.FeaturedContent) FeaturedContentDetailDTO {
	base := featuredContentDTO(c)
	return FeaturedContentDetailDTO{
		Category:      base.Category,
		CategoryLabel: base.CategoryLabel,
		Content:       c.Content,
		ContentID:     base.ContentID,
		ContentType:   c.ContentType,
		CoverImage:    base.CoverImage,
		CreatedAt:     base.CreatedAt,
		Language:      base.Language,
		DocxURL:       c.DocxURL,
		PublishedAt:   base.PublishedAt,
		Related:       []FeaturedContentDTO{},
		SortOrder:     base.SortOrder,
		Source:        base.Source,
		Status:        base.Status,
		Summary:       base.Summary,
		Title:         base.Title,
		UpdatedAt:     base.UpdatedAt,
		ViewCount:     base.ViewCount,
	}
}

func featuredContentAdminDetailDTO(c *model.FeaturedContent) FeaturedContentAdminDetailDTO {
	base := featuredContentDTO(c)
	return FeaturedContentAdminDetailDTO{
		Category:      base.Category,
		CategoryLabel: base.CategoryLabel,
		Content:       c.Content,
		ContentID:     base.ContentID,
		ContentType:   c.ContentType,
		CoverImage:    base.CoverImage,
		CreatedAt:     base.CreatedAt,
		Language:      base.Language,
		DocxURL:       c.DocxURL,
		PublishedAt:   base.PublishedAt,
		ScheduledAt:   timefmt.FormatTimePtr(c.ScheduledAt),
		SortOrder:     base.SortOrder,
		Source:        base.Source,
		Status:        base.Status,
		Summary:       base.Summary,
		Title:         base.Title,
		UpdatedAt:     base.UpdatedAt,
		ViewCount:     base.ViewCount,
	}
}

func featuredContentAdminListDTO(c *model.FeaturedContent) FeaturedContentAdminListDTO {
	return FeaturedContentAdminListDTO{
		Category:      c.Category,
		CategoryLabel: featuredCategoryLabel(c.Category, c.Language),
		ContentID:     c.ContentID,
		ContentType:   c.ContentType,
		CoverImage:    c.CoverImage,
		CreatedAt:     timefmt.FormatISO(c.CreatedAt),
		Language:      c.Language,
		PublishedAt:   featuredPublishedAt(c.PublishedAt),
		ScheduledAt:   timefmt.FormatTimePtr(c.ScheduledAt),
		SortOrder:     c.SortOrder,
		Source:        c.Source,
		Status:        c.Status,
		Summary:       c.Summary,
		Title:         c.Title,
		UpdatedAt:     timefmt.FormatISO(c.UpdatedAt),
		ViewCount:     c.ViewCount,
	}
}

func featuredNavDTO(c *model.FeaturedContent) FeaturedNavDTO {
	return FeaturedNavDTO{
		Category:      c.Category,
		CategoryLabel: featuredCategoryLabel(c.Category, c.Language),
		ContentID:     c.ContentID,
		Language:      c.Language,
		PublishedAt:   featuredPublishedAt(c.PublishedAt),
		Title:         c.Title,
	}
}
