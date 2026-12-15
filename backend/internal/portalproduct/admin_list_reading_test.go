package portalproduct

import (
	"encoding/json"
	"testing"
)

// 分页收益的读数用例：同一批 200 条产品，整表取回与取一页的**响应体字节数**差多少。
//
// 为什么留这条：本页卡顿的成因之一是「每次进入/每次轮询都把整表连同 draft+live 两个完整
// Fields 传一遍」。分页修好之后这个差值就是修好多少的直接读数，改动退化时它会跟着变。
// 只打日志不设阈值（阈值会在产品文案变长时误红）。
func TestAdminListPayloadBytes(t *testing.T) {
	service := newTestService(t, portalMemoryDB(t))
	seedAdminProducts(t, service, 200)

	page, err := service.ListPaged(t.Context(), AdminListQuery{Page: 1, PageSize: 20})
	if err != nil {
		t.Fatalf("取一页失败: %v", err)
	}
	all, err := service.ListPaged(t.Context(), AdminListQuery{Page: 1, PageSize: 100})
	if err != nil {
		t.Fatalf("取上限页失败: %v", err)
	}

	one, err := json.Marshal(page.Products)
	if err != nil {
		t.Fatal(err)
	}
	// 整表形态：把 200 行全取出来（分页之前 list 就是这个形状）。
	var whole []AdminProduct
	if err := service.db.WithContext(t.Context()).Order("updated_at DESC, code").Find(&whole).Error; err != nil {
		t.Fatal(err)
	}
	for i := range whole {
		whole[i].State = productState(whole[i].Product)
	}
	wholeBytes, err := json.Marshal(whole)
	if err != nil {
		t.Fatal(err)
	}
	maxBytes, err := json.Marshal(all.Products)
	if err != nil {
		t.Fatal(err)
	}

	t.Logf("PAYLOAD_READING total=%d one_page_rows=%d one_page_bytes=%d max_page_rows=%d max_page_bytes=%d whole_table_bytes=%d",
		page.Total, len(page.Products), len(one), len(all.Products), len(maxBytes), len(wholeBytes))
	if len(page.Products) != 20 || page.Total != 200 {
		t.Fatalf("一页 = %d 行 / total=%d，期望 20 / 200", len(page.Products), page.Total)
	}
}
