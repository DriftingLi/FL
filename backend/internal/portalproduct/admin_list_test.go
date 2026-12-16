package portalproduct

import (
	"errors"
	"fmt"
	"testing"
	"time"
)

// 管理端列表的读面判据：分页钳制、四条筛选轴、状态四档、以及「筛出来的行与标出的状态一致」。
//
// 全部走真实出口 ListPaged（内存 SQLite），不 mock 查询层——这一层的价值就在 SQL 投影，
// mock 掉它等于只测 Go 侧的 productState。

// seedAdminProducts 造 n 条已发布且 draft == live 的产品（= online），供分页用例使用。
//
// 封面必须走真实上传：Save 会 ensureMediaExists 校验封面 id 存在，塞一个假的 id 会被拒。
// 一张 2×2 PNG 复用到所有行（只校验存在性，不比对内容）。
func seedAdminProducts(t *testing.T, service *Service, n int) []Product {
	t.Helper()
	ctx := t.Context()
	cover, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatalf("上传测试封面失败: %v", err)
	}
	products := make([]Product, 0, n)
	for i := range n {
		code := fmt.Sprintf("page-%02d", i)
		product, err := service.Save(ctx, code, 0, Fields{
			Category: "large-forklifts",
			NameZH:   fmt.Sprintf("分页产品 %02d", i),
			Model:    fmt.Sprintf("MDL-%02d", i),
			Cover:    cover,
		})
		if err != nil {
			t.Fatalf("造第 %d 条产品失败: %v", i, err)
		}
		// 发布后 draft == live，状态落在 online；updated_at 拉开顺序让排序稳定。
		if err := service.db.Model(&Product{}).Where("code = ?", product.Code).
			Updates(map[string]any{"published": true, "live": fieldsJSON(product.Draft), "updated_at": time.Now().Add(time.Duration(i) * time.Second)}).Error; err != nil {
			t.Fatalf("发布第 %d 条产品失败: %v", i, err)
		}
		products = append(products, product)
	}
	return products
}

func TestAdminListPagination(t *testing.T) {
	service := newTestService(t, portalMemoryDB(t))
	seedAdminProducts(t, service, 25)

	first, err := service.ListPaged(t.Context(), AdminListQuery{Page: 1, PageSize: 20})
	if err != nil {
		t.Fatalf("第一页失败: %v", err)
	}
	if len(first.Products) != 20 || first.Total != 25 || first.Page != 1 || first.PageSize != 20 {
		t.Fatalf("第一页 = %d 行 / total=%d / page=%d / size=%d，期望 20 / 25 / 1 / 20",
			len(first.Products), first.Total, first.Page, first.PageSize)
	}

	second, err := service.ListPaged(t.Context(), AdminListQuery{Page: 2, PageSize: 20})
	if err != nil {
		t.Fatalf("第二页失败: %v", err)
	}
	if len(second.Products) != 5 || second.Total != 25 {
		t.Fatalf("第二页 = %d 行 / total=%d，期望 5 / 25", len(second.Products), second.Total)
	}

	// 两页不得有交集（分页的意义就在这里）。
	seen := map[string]bool{}
	for _, p := range first.Products {
		seen[p.Code] = true
	}
	for _, p := range second.Products {
		if seen[p.Code] {
			t.Fatalf("产品 %s 同时出现在两页", p.Code)
		}
	}
}

func TestAdminListPageSizeClamp(t *testing.T) {
	service := newTestService(t, portalMemoryDB(t))
	seedAdminProducts(t, service, 3)

	// 0 / 负数 → 默认页大小；超上限 → 回退默认值（ClampMax 口径，不是截断）。
	for _, tc := range []struct{ in, want int }{{0, adminListDefaultPageSize}, {-5, adminListDefaultPageSize}, {adminListMaxPageSize + 1, adminListDefaultPageSize}} {
		page, err := service.ListPaged(t.Context(), AdminListQuery{Page: 1, PageSize: tc.in})
		if err != nil {
			t.Fatalf("page_size=%d 失败: %v", tc.in, err)
		}
		if page.PageSize != tc.want {
			t.Fatalf("page_size=%d 归一后 = %d，期望 %d", tc.in, page.PageSize, tc.want)
		}
	}
}

func TestAdminListStateAndStatusFilter(t *testing.T) {
	service := newTestService(t, portalMemoryDB(t))
	ctx := t.Context()

	cover, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatalf("上传测试封面失败: %v", err)
	}
	// draft：未发布且 live 为空（Save 之后 live 是零值）。
	draft, err := service.Save(ctx, "state-draft", 0, Fields{Category: "large-forklifts", NameZH: "草稿产品", Cover: cover})
	if err != nil {
		t.Fatal(err)
	}
	// offline：未发布但 live 有名称——先发布再下架。
	offline, err := service.Save(ctx, "state-offline", 0, Fields{Category: "large-forklifts", NameZH: "下架产品", Cover: cover})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.SetPublished(ctx, []Change{{Code: offline.Code, Version: offline.Version}}, true); err != nil {
		t.Fatal(err)
	}
	var offlineNow Product
	if err := service.db.First(&offlineNow, "code = ?", offline.Code).Error; err != nil {
		t.Fatal(err)
	}
	if err := service.SetPublished(ctx, []Change{{Code: offlineNow.Code, Version: offlineNow.Version}}, false); err != nil {
		t.Fatal(err)
	}
	// online：已发布且 draft == live。
	if _, err := service.Save(ctx, "state-online", 0, Fields{Category: "large-forklifts", NameZH: "上架产品", Cover: cover}); err != nil {
		t.Fatal(err)
	}
	var onlineNow Product
	if err := service.db.First(&onlineNow, "code = ?", "state-online").Error; err != nil {
		t.Fatal(err)
	}
	if err := service.SetPublished(ctx, []Change{{Code: onlineNow.Code, Version: onlineNow.Version}}, true); err != nil {
		t.Fatal(err)
	}
	// pending：已发布后又改了草稿。
	if _, err := service.Save(ctx, "state-pending", 0, Fields{Category: "large-forklifts", NameZH: "待发布产品", Cover: cover}); err != nil {
		t.Fatal(err)
	}
	var pendingNow Product
	if err := service.db.First(&pendingNow, "code = ?", "state-pending").Error; err != nil {
		t.Fatal(err)
	}
	if err := service.SetPublished(ctx, []Change{{Code: pendingNow.Code, Version: pendingNow.Version}}, true); err != nil {
		t.Fatal(err)
	}
	if err := service.db.First(&pendingNow, "code = ?", "state-pending").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := service.Save(ctx, pendingNow.Code, pendingNow.Version, Fields{
		Category: "large-forklifts", NameZH: "待发布产品（改过）", Cover: cover,
	}); err != nil {
		t.Fatal(err)
	}

	page, err := service.ListPaged(ctx, AdminListQuery{})
	if err != nil {
		t.Fatal(err)
	}
	states := map[string]string{}
	for _, product := range page.Products {
		states[product.Code] = product.State
	}
	want := map[string]string{
		draft.Code:      StateDraft,
		offline.Code:    StateOffline,
		"state-online":  StateOnline,
		"state-pending": StatePending,
	}
	for code, expected := range want {
		if states[code] != expected {
			t.Fatalf("%s 的状态 = %q，期望 %q（全部：%v）", code, states[code], expected, states)
		}
	}

	// 筛选：每一档都只回自己那一行，且**筛出来的行与标出的状态一致**（SQL CASE 与 Go 版同判据）。
	for code, status := range want {
		filtered, err := service.ListPaged(ctx, AdminListQuery{Status: status})
		if err != nil {
			t.Fatalf("按 %s 筛选失败: %v", status, err)
		}
		if len(filtered.Products) != 1 || filtered.Products[0].Code != code {
			t.Fatalf("按 %s 筛选 = %v，期望只有 %s", status, codesOf(filtered.Products), code)
		}
		if filtered.Products[0].State != status {
			t.Fatalf("按 %s 筛出来的行状态是 %q", status, filtered.Products[0].State)
		}
	}
}

func TestAdminListInvalidStatus(t *testing.T) {
	service := newTestService(t, portalMemoryDB(t))
	_, err := service.ListPaged(t.Context(), AdminListQuery{Status: "archived"})
	var invalid InputError
	if !errors.As(err, &invalid) {
		t.Fatalf("非法状态应报 InputError，实际 %v", err)
	}
}

func TestAdminListKeyword(t *testing.T) {
	service := newTestService(t, portalMemoryDB(t))
	ctx := t.Context()
	kwCover, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatalf("上传测试封面失败: %v", err)
	}
	if _, err := service.Save(ctx, "kw-cpd25", 0, Fields{Category: "large-forklifts", NameZH: "电动叉车", Model: "CPD25", Cover: kwCover}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Save(ctx, "kw-diesel", 0, Fields{Category: "large-forklifts", NameZH: "内燃叉车", Model: "FD30", Cover: kwCover}); err != nil {
		t.Fatal(err)
	}
	// 名字里带 LIKE 元字符：不转义的话搜 % 会把整表刷出来。
	if _, err := service.Save(ctx, "kw-percent", 0, Fields{Category: "large-forklifts", NameZH: "折扣 100% 车型", Cover: kwCover}); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		keyword string
		want    []string
	}{
		{"电动", []string{"kw-cpd25"}},
		{"cpd25", []string{"kw-cpd25"}}, // 编号与型号都命中，不分大小写
		{"fd30", []string{"kw-diesel"}},
		{"%", []string{"kw-percent"}}, // 元字符按字面
	} {
		page, err := service.ListPaged(ctx, AdminListQuery{Keyword: tc.keyword})
		if err != nil {
			t.Fatalf("关键词 %q 失败: %v", tc.keyword, err)
		}
		if got := codesOf(page.Products); len(got) != len(tc.want) || (len(got) > 0 && got[0] != tc.want[0]) {
			t.Fatalf("关键词 %q 命中 %v，期望 %v", tc.keyword, got, tc.want)
		}
	}
}

func TestAdminListCategorySubtree(t *testing.T) {
	service := newTestService(t, portalMemoryDB(t))
	ctx := t.Context()
	// 分类层级取自 taxonomy：产品只能落在**叶子**分类（normalize 要求 Parent != ""），
	// 所以取同一个父分类下的两个叶子，再用那个父分类查子树。
	parent := ""
	leaves := []string{}
	for _, category := range Categories {
		if category.Parent == "" {
			continue
		}
		if parent == "" {
			parent = category.Parent
		}
		if category.Parent == parent && len(leaves) < 2 {
			leaves = append(leaves, category.Key)
		}
	}
	if parent == "" || len(leaves) < 2 {
		t.Fatal("分类表里找不到同一父分类下的两个叶子分类，用例无法构造")
	}
	parentCategory, child := parent, leaves[1]
	catCover, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatalf("上传测试封面失败: %v", err)
	}
	if _, err := service.Save(ctx, "cat-parent", 0, Fields{Category: leaves[0], NameZH: "同父叶子一", Cover: catCover}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Save(ctx, "cat-child", 0, Fields{Category: child, NameZH: "子分类产品", Cover: catCover}); err != nil {
		t.Fatal(err)
	}

	// 选父分类要同时带出两个叶子下的产品（与前端原来的「自身或任一祖先」判据等价）。
	page, err := service.ListPaged(ctx, AdminListQuery{Category: parentCategory})
	if err != nil {
		t.Fatal(err)
	}
	got := codesOf(page.Products)
	if len(got) != 2 {
		t.Fatalf("父分类 %s 命中 %v，期望 2 条（叶子 %v）", parentCategory, got, leaves)
	}
	// 只选其中一个叶子时只回那一行（子树判据不是「忽略 category」）。
	one, err := service.ListPaged(ctx, AdminListQuery{Category: child})
	if err != nil {
		t.Fatal(err)
	}
	if got := codesOf(one.Products); len(got) != 1 || got[0] != "cat-child" {
		t.Fatalf("叶子 %s 命中 %v，期望只有 cat-child", child, got)
	}
}
