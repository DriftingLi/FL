package portalproduct

import (
	"context"
	"database/sql"
	"strings"

	"gorm.io/gorm"

	"forklift-training/internal/textx"
	"forklift-training/pkg/paging"
)

// 管理端产品列表的分页 / 筛选 / 状态判据。
//
// 为什么单独一个文件：catalog.go 是产品本体（字段、校验、保存、发布），这里是**列表读面**——
// 四条筛选轴与状态四档是它自己的判据，混进 catalog.go 会把「写产品」与「怎么读一页」搅在一起。

// 产品状态四档。取值是契约（前端 STATE 表与 swagger 都按它渲染），改字面量等于改接口。
const (
	StateDraft   = "draft"
	StateOnline  = "online"
	StatePending = "pending"
	StateOffline = "offline"
)

// adminStateCases 状态四档的 SQL 投影。
//
// 语义与前端此前的 stateOf 逐字等价（未发布 + live 无名称 = 草稿；未发布 + live 有名称 = 已下架；
// 已发布且 draft 与 live 相同 = 已上架；否则待发布修改）。搬到 SQL 是为了让 status 能当**筛选轴**——
// 留在前端就只能先取全表再过滤，那正是本页卡顿的成因之一。
//
// `draft = live` 跨引擎成立：PG 侧是 jsonb 语义相等；SQLite 侧两列都由同一个 Fields 结构体经
// gorm serializer 的 json.Marshal 写出，字段序确定，故是同一段文本的相等比较。
const adminStateCases = "CASE " +
	"WHEN published THEN CASE WHEN draft = live THEN '" + StateOnline + "' ELSE '" + StatePending + "' END " +
	"WHEN COALESCE(live->>'name_zh', '') <> '' THEN '" + StateOffline + "' " +
	"ELSE '" + StateDraft + "' END"

// AdminProduct 管理端列表的一行：Product 原样嵌入（响应形状纯增量），外加服务端算好的状态。
type AdminProduct struct {
	Product
	State     string             `json:"state"`
	Generated map[string]bool    `gorm:"-" json:"generated,omitempty" extensions:"x-optional"`
	Issues    []TranslationIssue `gorm:"-" json:"issues,omitempty" extensions:"x-optional"`
}

func (s *Service) adminSnapshot(ctx context.Context, query AdminListQuery) (AdminList, error) {
	var result AdminList
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		reader := New(tx, s.files)
		page, err := reader.ListPaged(ctx, query)
		if err != nil {
			return err
		}
		statuses, pending, err := reader.translationStatusesOf(ctx, page.Products)
		if err != nil {
			return err
		}
		result = AdminList{
			Products: page.Products, Page: page.Page, PageSize: page.PageSize, Total: page.Total,
			Categories: Categories, Translations: statuses, TranslationPending: pending,
		}
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return result, err
}

// AdminListQuery 管理端列表查询。零值即「第一页、默认页大小、无筛选」。
type AdminListQuery struct {
	Page     int
	PageSize int
	// Keyword 命中产品编号与中/英/俄名称、型号（不分大小写，LIKE 元字符按字面）。
	Keyword string
	// Category 分类 key：命中它**及其子孙**，与前端原来的「自身或任一祖先」判据等价。
	Category string
	// Status 状态筛选；空 = 全部，非法值报 InputError（不静默当「全部」）。
	Status                   string
	Code, Translation, Codes string
	Queue                    bool
}

// AdminListPage 管理端列表的一页。
type AdminListPage struct {
	Products []AdminProduct
	Page     int
	PageSize int
	Total    int64
}

const (
	adminListDefaultPageSize = 20
	adminListMaxPageSize     = 100
)

// normalizeAdminStatus 校验状态筛选值：空 / all = 全部，其余必须是四档之一。
func normalizeAdminStatus(status string) (string, error) {
	status = strings.TrimSpace(status)
	switch status {
	case "", "all":
		return "", nil
	case StateDraft, StateOnline, StatePending, StateOffline:
		return status, nil
	default:
		return "", InputError("状态筛选值无效")
	}
}

// ListPaged 管理端列表：分页 + 四条筛选轴，一次查询取回「这一页 + 总数」。
//
// 走 pkg/paging.QueryWithMax（与 feedback / audit 同一条样板）：参数钳制、count 与 find 同作用域、
// DB 错误一律上抛（ADR-0056 §1）。超过 maxPageSize 的页大小回退默认值而不是截断——ClampMax 的口径。
func (s *Service) ListPaged(ctx context.Context, query AdminListQuery) (AdminListPage, error) {
	if strings.Count(query.Codes, ",") >= 100 {
		return AdminListPage{}, InputError("每次最多查询 100 款产品")
	}
	switch query.Translation {
	case "", "issues", translationDone, translationFailed, translationQueued, translationRunning, translationReview:
	default:
		return AdminListPage{}, InputError("翻译状态无效")
	}
	status, err := normalizeAdminStatus(query.Status)
	if err != nil {
		return AdminListPage{}, err
	}
	category := strings.TrimSpace(query.Category)
	keyword := strings.TrimSpace(query.Keyword)

	build := func(q *gorm.DB) *gorm.DB {
		if query.Codes != "" {
			q = q.Where("code IN ?", strings.Split(query.Codes, ","))
		}
		if query.Code != "" {
			q = q.Where("code = ?", query.Code)
		}
		if query.Queue {
			q = q.Where(adminStateCases+" IN ?", []string{StateDraft, StatePending})
		}
		q = translationFilter(q, query.Translation)
		if keyword != "" {
			pattern := textx.LikePattern(keyword)
			q = q.Where(adminKeywordHit, pattern, pattern, pattern, pattern, pattern, pattern, pattern)
		}
		if category != "" {
			q = q.Where("draft->>'category' IN ?", categorySubtree(category))
		}
		if status != "" {
			q = q.Where(adminStateCases+" = ?", status)
		}
		return q
	}

	rows, total, page, pageSize, err := paging.QueryWithMax[Product](
		s.db.WithContext(ctx), query.Page, query.PageSize,
		adminListDefaultPageSize, adminListMaxPageSize, "updated_at DESC, code", build)
	if err != nil {
		return AdminListPage{}, err
	}
	products := make([]AdminProduct, 0, len(rows))
	for _, row := range rows {
		products = append(products, AdminProduct{Product: row, State: productState(row)})
	}
	return AdminListPage{Products: products, Page: page, PageSize: pageSize, Total: total}, nil
}

// productState 与 adminStateCases 同一判据的 Go 版（列表行直接带上，前端不再自己推导）。
//
// 两处实现同一语义是**刻意的**：SQL 那版负责筛选，Go 这版负责出值；筛出来的行与标出的状态
// 必须一致，所以两边都由下面这一条函数 / 上面那一条 CASE 表达同一段判据，并由单测交叉验证。
func productState(product Product) string {
	if product.Published {
		if fieldsJSON(product.Draft) == fieldsJSON(product.Live) {
			return StateOnline
		}
		return StatePending
	}
	if product.Live.NameZH != "" {
		return StateOffline
	}
	return StateDraft
}

// adminKeywordHit 关键词匹配的 SQL 片段：编号 ∪ 中/英/俄名称 ∪ 型号，不分大小写、LIKE 元字符按字面。
//
// 为什么是 LOWER(...) LIKE ? ESCAPE 而不是 ILIKE：测试用内存 SQLite、生产用 PostgreSQL，
// SQLite 没有 ILIKE（internal/course/public_school.go 已踩过）。两侧都转小写 + 显式 ESCAPE，
// 换引擎不改判据。七个占位符与 ListPaged 里传入的七个 pattern 一一对应。
const adminKeywordHit = "(LOWER(code) LIKE ? ESCAPE '\\'" +
	" OR LOWER(draft->>'name_zh') LIKE ? ESCAPE '\\'" +
	" OR LOWER(draft->>'name_en') LIKE ? ESCAPE '\\'" +
	" OR LOWER(draft->>'name_ru') LIKE ? ESCAPE '\\'" +
	" OR LOWER(draft->>'model') LIKE ? ESCAPE '\\'" +
	" OR LOWER(draft->>'model_en') LIKE ? ESCAPE '\\'" +
	" OR LOWER(draft->>'model_ru') LIKE ? ESCAPE '\\')"
