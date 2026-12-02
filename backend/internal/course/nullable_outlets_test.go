// 课程域的 nullable 行为例（域包版本；由 internal/service/nullable_declaration_test.go 拆出，波 3b-1）。
package course

import (
	"context"
	"testing"

	"go.uber.org/zap"

	"forklift-training/internal/model"
	"forklift-training/internal/testutil"
)

// nullableOutlets 键 = 包名.类型名.json键（与判据 4 的账同一格式），值 = 走真实出口取到的结果。
//
// 新增一条 nullable 声明时必须同时在这里留一行，否则 apitypes 的判据 4 当场点名；
// 反过来，把某条改判成 nonnil 而不删这里的键，会被「表里有键、字段却不是 nullable」那半边抓到。
var nullableOutlets = map[string]func(t *testing.T) any{
	"course.ChapterSlidesDTO.slides": outletChapterSlidesWithoutRenderer,
}

// nullableOutletTables 是域包这张 nullable 表的汇总点；runner 逐条执行它（理由同留驻侧
// internal/core/nullable_declaration_test.go：一张只有 AST 在看的表就是花名册）。
var nullableOutletTables []map[string]func(t *testing.T) any

func init() {
	nullableOutletTables = append(nullableOutletTables, nullableOutlets)
}

// TestNullableDeclaredOutletsEmitNull 每条登记过的出口都必须真的发出 null。
//
// 键名反推 json 键：表键最后一段就是要看的键；对不上（字段被改名、被 omitempty 掉、
// 或整个类型不在射程里）一律判红，不留「找不到就当通过」的分支。
func TestNullableDeclaredOutletsEmitNull(t *testing.T) {
	testutil.AssertNullableOutlets(t, nullableOutletTables)
}

// outletChapterSlidesWithoutRenderer 真出口：章节挂了 PPT 但服务没注入 slideRenderer ⇒
// generateSlides 直接返回 nil，DTO 的 slides 键发出 `null`（不是 `[]`）。
func outletChapterSlidesWithoutRenderer(t *testing.T) any {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	spec := model.Specialty{Code: "nle", Name: "台账方向", SortOrder: 1, Status: 1}
	if err := db.Create(&spec).Error; err != nil {
		t.Fatalf("播种方向失败: %v", err)
	}
	lv := model.CourseLevel{Code: "nle-lv", Name: "台账等级", SortOrder: 1, Status: 1}
	if err := db.Create(&lv).Error; err != nil {
		t.Fatalf("播种等级失败: %v", err)
	}
	crs := model.Course{Name: "台账课程", CategoryID: &testutil.SeedTrainingCategory(t, db, "课程分类").ID, Status: 1, SpecialtyID: &spec.SpecialtyID, LevelID: &lv.LevelID}
	if err := db.Create(&crs).Error; err != nil {
		t.Fatalf("播种课程失败: %v", err)
	}
	ch := model.Chapter{
		CourseID: crs.CourseID, Title: "台账章节", OrderNum: 1,
		ContentType: "ppt", FileURL: "/uploads/ledger.ppt",
	}
	if err := db.Create(&ch).Error; err != nil {
		t.Fatalf("播种章节失败: %v", err)
	}
	// C11：幻灯片读面同谓词——夹具章节走真实过审路径出已发布槽
	if err := SubmitChapterForReview(context.Background(), db, ch.ChapterID, 7); err != nil {
		t.Fatalf("夹具提交审核失败: %v", err)
	}
	if err := ApproveChapterReview(context.Background(), db, ch.ChapterID); err != nil {
		t.Fatalf("夹具过审失败: %v", err)
	}
	// slideRenderer 传 nil 就是生产上「未配置转图能力」那一档，不是为测试造的分支。
	out, err := NewService(db, nil, zap.NewNop()).GetChapterSlides(ch.ChapterID, 1)
	if err != nil {
		t.Fatalf("取幻灯片失败: %v", err)
	}
	return out
}
