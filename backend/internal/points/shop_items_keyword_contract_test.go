// 契约测试 #3289：商城在售列表的 keyword——命中商品标题或描述、LIKE 元字符按字面、
// 与既有分类/积分区间筛选 AND 叠加、不传时在售过滤与排序一字不变。
package points

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"forklift-training/internal/model"
	"forklift-training/internal/testutil"
)

func TestShopItemsKeywordContract(t *testing.T) {
	t.Parallel()
	db := testutil.NewMemoryDB(t)
	r, sess := newShopItemsRouter(t, db)

	for _, sku := range []string{"kw_book", "kw_material", "kw_pct"} {
		withShopSKUDeclForTest(t, sku, shopSKUDecl{
			EntitlementSKU: func(refID string) string { return "gold:" + refID },
			ReadBy:         "关键词契约测试",
		})
	}
	desc := "含 3 套真题与解析"
	rows := []model.PointsShopItem{
		{SKU: "kw_book", Title: "图书系列", Price: 300, Category: "book", Enabled: true, Description: &desc},
		{SKU: "kw_material", Title: "维修资料", Price: 800, Category: "material", Enabled: true},
		{SKU: "kw_pct", Title: "100%正品", Price: 100, Category: "other", Enabled: true},
	}
	for i := range rows {
		if err := db.Create(&rows[i]).Error; err != nil {
			t.Fatalf("建商城行失败: %v", err)
		}
	}

	buyer := testutil.SeedStudent(t, db, "kw_buyer", "x")
	token, err := sess.Issue(int(buyer.ID), buyer.Account, "hrwai_user")
	if err != nil {
		t.Fatalf("签发 token 失败: %v", err)
	}

	list := func(query string) []string {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, "/api/points/shop/items"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("%s 应 200, got %d %s", query, w.Code, w.Body.String())
		}
		var env struct {
			Data ShopItemsResult `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
			t.Fatalf("解析 %s 失败: %v", query, err)
		}
		skus := make([]string, 0, len(env.Data.Items))
		for _, it := range env.Data.Items {
			skus = append(skus, it.SKU)
		}
		return skus
	}

	// 1. 标题命中。
	if got := list("?keyword=" + url.QueryEscape("图书")); len(got) != 1 || got[0] != "kw_book" {
		t.Fatalf("关键词「图书」应只命中 kw_book, got %v", got)
	}

	// 2. 描述命中（标题不含该词）。
	if got := list("?keyword=" + url.QueryEscape("真题")); len(got) != 1 || got[0] != "kw_book" {
		t.Fatalf("关键词「真题」应只命中描述含它的 kw_book, got %v", got)
	}

	// 3. LIKE 元字符按字面：`%` 不得退化成「匹配全部」。
	if got := list("?keyword=" + url.QueryEscape("%")); len(got) != 1 || got[0] != "kw_pct" {
		t.Fatalf("关键词「%%」应按字面只命中标题含百分号的 kw_pct, got %v", got)
	}

	// 4. 下划线同理。
	if got := list("?keyword=" + url.QueryEscape("_")); len(got) != 0 {
		t.Fatalf("关键词「_」应零命中, got %v", got)
	}

	// 5. 与既有分类筛选 AND 叠加。
	if got := list("?category=material&keyword=" + url.QueryEscape("维修")); len(got) != 1 || got[0] != "kw_material" {
		t.Fatalf("category=material 与关键词应 AND 叠加成 kw_material, got %v", got)
	}
	if got := list("?category=book&keyword=" + url.QueryEscape("维修")); len(got) != 0 {
		t.Fatalf("分类不匹配时关键词命中也要被 AND 掉, got %v", got)
	}

	// 6. 不传 keyword 时行为不变：三行在售商品都在。
	if got := list(""); len(got) != len(rows) {
		t.Fatalf("不传 keyword 应返回全部 %d 行在售商品, got %v", len(rows), got)
	}
}
