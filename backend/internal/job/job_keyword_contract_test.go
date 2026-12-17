// 契约测试 #3289：岗位列表的 keyword——命中职位名称或描述、LIKE 元字符按字面、
// 与既有筛选 AND 叠加、不传时列表与分页一字不变。
package job

import (
	"testing"

	"go.uber.org/zap"

	"forklift-training/internal/model"
	"forklift-training/internal/testutil"
)

func TestJobListKeywordContract(t *testing.T) {
	t.Parallel()
	db := testutil.NewMemoryDB(t)
	svc := NewService(db, zap.NewNop())

	seed := []struct{ title, desc string }{
		{"叉车维修技师", "负责液压系统保养"},
		{"仓储管理员", "仓库日常管理与盘点"},
		{"100%安全员", "百分号出现在职位名称里"},
	}
	for _, s := range seed {
		row := model.JobPosting{RecruiterID: 1, Title: s.title, Description: s.desc, Status: "open",
			PublishedAt: testutil.Now(), CreatedAt: testutil.Now()}
		if err := db.Create(&row).Error; err != nil {
			t.Fatalf("播职位 %q 失败: %v", s.title, err)
		}
	}

	list := func(keyword string) (int64, []string) {
		t.Helper()
		res, err := svc.List(0, JobListParams{Page: 1, PageSize: 20, Keyword: keyword})
		if err != nil {
			t.Fatalf("列表失败: %v", err)
		}
		titles := make([]string, 0, len(res.Items))
		for _, it := range res.Items {
			titles = append(titles, it.Title)
		}
		return res.Total, titles
	}

	// 1. 标题命中。
	if total, titles := list("叉车"); total != 1 || titles[0] != "叉车维修技师" {
		t.Fatalf("关键词「叉车」应只命中标题含它的职位, got total=%d %v", total, titles)
	}

	// 2. 描述命中（标题不含该词）。
	if total, titles := list("液压"); total != 1 || titles[0] != "叉车维修技师" {
		t.Fatalf("关键词「液压」应只命中描述含它的职位, got total=%d %v", total, titles)
	}

	// 3. LIKE 元字符按字面：`%` 不得退化成「匹配全部」。
	if total, titles := list("%"); total != 1 || titles[0] != "100%安全员" {
		t.Fatalf("关键词「%%」应按字面只命中名称含百分号的那条, got total=%d %v", total, titles)
	}

	// 4. 下划线同理。
	if total, titles := list("_"); total != 0 {
		t.Fatalf("关键词「_」应零命中, got total=%d %v", total, titles)
	}

	// 5. 不传 keyword 时行为不变：三条职位都在。
	if total, _ := list(""); total != int64(len(seed)) {
		t.Fatalf("不传 keyword 应返回全部 %d 条, got total=%d", len(seed), total)
	}
}

// TestJobListKeywordAndsWithFilters 关键词与既有筛选是 AND，不是 OR（票面 AC 明写）。
func TestJobListKeywordAndsWithFilters(t *testing.T) {
	t.Parallel()
	db := testutil.NewMemoryDB(t)
	svc := NewService(db, zap.NewNop())

	hit := model.JobPosting{RecruiterID: 1, Title: "叉车维修技师", Region: "江苏省/苏州市", Status: "open",
		PublishedAt: testutil.Now(), CreatedAt: testutil.Now()}
	miss := model.JobPosting{RecruiterID: 1, Title: "叉车司机", Region: "浙江省/杭州市", Status: "open",
		PublishedAt: testutil.Now(), CreatedAt: testutil.Now()}
	for _, row := range []*model.JobPosting{&hit, &miss} {
		if err := db.Create(row).Error; err != nil {
			t.Fatalf("播职位失败: %v", err)
		}
	}

	res, err := svc.List(0, JobListParams{Page: 1, PageSize: 20, Keyword: "叉车", Region: "苏州"})
	if err != nil {
		t.Fatalf("列表失败: %v", err)
	}
	if res.Total != 1 || len(res.Items) != 1 || res.Items[0].Title != "叉车维修技师" {
		t.Fatalf("关键词与地区筛选应 AND 叠加成 1 条, got total=%d items=%+v", res.Total, res.Items)
	}
}
