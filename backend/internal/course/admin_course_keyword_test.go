// 契约测试 #3289：课程列表的 keyword 是**共享口径**（管理端与学员端走同一个 CourseListOptions.Keyword），
// 所以「名称 ∪ 简介」这条匹配面必须在两侧同时成立——只在学员端测，管理端漂回「只匹配名称」也照样绿。
//
// 管理端的关键词面比学员端宽（不筛 OnlyMounted），这里只钉匹配面本身，不重复学员端的可见性判据。
package course

import (
	"testing"

	"go.uber.org/zap"

	"forklift-training/internal/model"
	"forklift-training/internal/scope"
	"forklift-training/internal/testutil"
)

func TestAdminCourseKeywordMatchesNameAndDescription(t *testing.T) {
	t.Parallel()
	db := testutil.NewMemoryDB(t)
	svc := NewAdminService(db, nil, nil, zap.NewNop())
	category := testutil.SeedTrainingCategory(t, db, "搜索分类")

	rows := []struct{ name, desc string }{
		{"液压系统维修", "讲液压泵"},
		{"电气基础", "液压只作背景"},
		{"100%安全操作", "百分号在名称里"},
		{"无关课程", "管理流程"},
	}
	for _, r := range rows {
		c := model.Course{Name: r.name, Description: r.desc, CategoryID: &category.ID, Status: 1, CreatedAt: testutil.Now()}
		if err := db.Create(&c).Error; err != nil {
			t.Fatalf("创建课程 %q 失败: %v", r.name, err)
		}
	}

	names := func(keyword string) []string {
		t.Helper()
		page, err := svc.GetCourses(1, 20, keyword, nil, nil, nil, scope.CategoryFilter{}, "all", nil)
		if err != nil {
			t.Fatalf("管理端列表 keyword=%q 失败: %v", keyword, err)
		}
		out := make([]string, 0, len(page.Courses))
		for _, c := range page.Courses {
			out = append(out, c.Name)
		}
		return out
	}

	// 1. 名称 ∪ 简介：两门命中。
	if got := names("液压"); len(got) != 2 {
		t.Fatalf("管理端关键词「液压」应命中名称 1 + 简介 1, got %v", got)
	}

	// 2. LIKE 元字符按字面：`%` 只命中名称里真的含百分号的那门。
	if got := names("%"); len(got) != 1 || got[0] != "100%安全操作" {
		t.Fatalf("管理端关键词「%%」应按字面命中 100%%安全操作, got %v", got)
	}

	// 3. 不传 keyword 时行为不变：四门全在。
	if got := names(""); len(got) != len(rows) {
		t.Fatalf("不传 keyword 应返回全部 %d 门, got %v", len(rows), got)
	}
}
