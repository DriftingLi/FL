// 精选域的 nonnil 行为例（ADR-0065 决策 5 判据 5）：跑真实出口、看发出的是 [] 还是 null。
//
// 为什么证据跟着域包走（ADR-0070）：判据 5 的表是「哪些域声明 nonnil、谁举证」的对应关系，
// 域包拆出去之后域的实现与它的举证住在同一个包里，改名/搬目录不会让两侧各自漂。
// 断言本体只有一份：testutil.AssertNonNilOutlets。
package featured

import (
	"encoding/json"
	"testing"

	"forklift-training/internal/testutil"
)

// nonnilOutletsFeatured 键 = 包名.类型名.json键，值 = 走真实出口取到的结果。
// 前缀 nonnilOutlets 是约定的证据表名：apitypes 的表态锁按它扫目录收键（见
// internal/apitypes/nullability_lock_test.go 的 nonNilEvidenceSources）。
var nonnilOutletsFeatured = map[string]func(t *testing.T) any{
	"featured.DocxBlocks.blocks":                    outletFeaturedDocxBlocksEmpty,
	"featured.FeaturedContentPageResult.items":      outletFeaturedPageEmpty,
	"featured.FeaturedContentDetailDTO.related":     outletFeaturedDetailNoRelated,
	"featured.FeaturedContentAdminPageResult.items": outletFeaturedAdminPageEmpty,
	"featured.FeaturedReconvertResult.results":      outletFeaturedReconvertEmpty,
}

// TestNonNilDeclaredOutletsNeverEmitNull 本域的举证入口（判据本体在 testutil）。
func TestNonNilDeclaredOutletsNeverEmitNull(t *testing.T) {
	testutil.AssertNonNilOutlets(t, []map[string]func(t *testing.T) any{nonnilOutletsFeatured})
}

func outletFeaturedPageEmpty(t *testing.T) any {
	t.Helper()
	svc, _ := newFeaturedTestSvc(t)
	res, err := svc.GetPublicList(1, 20, "", "")
	if err != nil {
		t.Fatalf("精选公开列表失败: %v", err)
	}
	return res
}

// outletFeaturedAdminPageEmpty 管理端列表空页（#1748）：行切片同样是 make(0,len) 出来的，
// 空页发 [] 而不是 null —— 管理端表格的 v-for 与分页都按非 null 用。
func outletFeaturedAdminPageEmpty(t *testing.T) any {
	t.Helper()
	svc, _ := newFeaturedTestSvc(t)
	res, err := svc.AdminList(1, 20, FeaturedAdminListQuery{})
	if err != nil {
		t.Fatalf("精选管理端列表失败: %v", err)
	}
	return res
}

// outletFeaturedReconvertEmpty 重转回执「一条都没有」的出口：results 是 make(0,len) 出来的，
// 但空 ids 会被 ReconvertDocxContents 挡成 400，所以这里走的是「全部 id 都不合法」那条路
// ——回执仍然逐条给（每条带原因），results 不为 null。
func outletFeaturedReconvertEmpty(t *testing.T) any {
	t.Helper()
	svc, _ := newFeaturedTestSvc(t)
	res, err := svc.ReconvertDocxContents([]int{99999})
	if err != nil {
		t.Fatalf("重转不存在的 id 不该整体失败: %v", err)
	}
	return res
}

// outletFeaturedDocxBlocksEmpty 正文块数组的「空文档」出口：空文档转换成功但一节块都没有时，
// 服务端补成 []（见 docx_conversion.go 的 RunDocxConversion），读者端拿到的仍是数组而不是 null ——
// 渲染件按「有块就渲染」判断，null 会让它掉回 docx 卡。
func outletFeaturedDocxBlocksEmpty(t *testing.T) any {
	t.Helper()
	svc, _, stub := newDocxConversionSvc(t)
	stub.blocks = json.RawMessage("[]")
	res, err := svc.UploadDocx([]byte("PK\x03\x04 empty docx"), "空正文.docx")
	if err != nil {
		t.Fatalf("上传 docx 失败: %v", err)
	}
	created, err := svc.Create(FeaturedContentInput{
		Title: "空正文", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: res.DocxURL, Status: publishedStatus(),
	})
	if err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}
	detail, err := svc.GetPublicDetail(created.ContentID, false)
	if err != nil {
		t.Fatalf("精选公开详情失败: %v", err)
	}
	if detail.DocxBlocks == nil {
		t.Fatal("已就绪文章的公开详情没有 docx_blocks")
	}
	return detail.DocxBlocks
}

// outletFeaturedDetailNoRelated related 的初值是 []FeaturedContentDTO{}，随后被
// `make(0,len(related))` 整格覆盖 ⇒ 同分类没有第二篇时发 `[]`（不是保留初值，故播一篇就够）。
func outletFeaturedDetailNoRelated(t *testing.T) any {
	t.Helper()
	svc, db := newFeaturedTestSvc(t)
	id := seedPublishedFeatured(t, db, "相关资讯为空", 0)
	res, err := svc.GetPublicDetail(id, false)
	if err != nil {
		t.Fatalf("精选公开详情失败: %v", err)
	}
	return res
}
