// 官网产品域的 nonnil 行为例（ADR-0065 决策 5 判据 5）：跑真实出口、看发出的是 [] 还是 null。
//
// 一格：管理端列表的 products —— 空表时必须发 []，而不是 null。
// 为什么这一格必须举证：`AdminList.Products` 标了 `nullability:"nonnil"`，那是对消费方的承诺，
// 而 paging.QueryWithMax 走 gorm Find，零行时切片是 nil；承诺靠 ListPaged 里那句 make 兑现，
// 只有真的走一次空表出口才能证明它没被某次重构改回 var。
//
// **本域尚未进 apitypes 表态锁的 sweptDirs**（所以这张表目前是自跑的行为例，不是判据 5 的证据源）。
// 原因：把整包纳进射程会一次点出 11 处存量未表态的集合字段（PublicProduct 的 5 格、Preview 的 3 格、
// Fields.DetailImages、AdminList 的 categories / translations）——那是「整域进射程」的一波独立工作，
// 与分页改动无关，不该混进同一个 PR。这一波做完后把 internal/portalproduct 加进
// nullability_lock_test.go 的 sweptDirs 与 nonNilEvidenceSources 即可，本文件无需改动。
package portalproduct

import (
	"testing"

	"gorm.io/gorm"

	"forklift-training/internal/testutil"
)

// portalMemoryDB 建好本域三张表的内存库（本文件与列表用例共用）。
func portalMemoryDB(t *testing.T) *gorm.DB {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}, &translationJob{}); err != nil {
		t.Fatalf("建表失败: %v", err)
	}
	return db
}

// nonnilOutletsPortalProduct 键 = 包名.类型名.json键，值 = 走真实出口取到的结果。
var nonnilOutletsPortalProduct = map[string]func(t *testing.T) any{
	"portalproduct.AdminList.products": outletAdminListEmpty,
}

// TestNonNilDeclaredOutletsNeverEmitNull 本域的举证入口（判据本体在 testutil）。
func TestNonNilDeclaredOutletsNeverEmitNull(t *testing.T) {
	testutil.AssertNonNilOutlets(t, []map[string]func(t *testing.T) any{nonnilOutletsPortalProduct})
}

// outletAdminListEmpty 空表读一页：products 是空集而不是 null。
// 走真实读面（ListPaged）而不是手搓 AdminList——零值结构体证明不了出口。
func outletAdminListEmpty(t *testing.T) any {
	t.Helper()
	service := newTestService(t, portalMemoryDB(t))
	page, err := service.ListPaged(t.Context(), AdminListQuery{})
	if err != nil {
		t.Fatalf("读取管理端列表失败: %v", err)
	}
	return AdminList{
		Products:           page.Products,
		Page:               page.Page,
		PageSize:           page.PageSize,
		Total:              page.Total,
		Categories:         Categories,
		Translations:       map[string]TranslationStatus{},
		TranslationPending: false,
	}
}
