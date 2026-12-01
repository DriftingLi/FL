// 内容精选分类契约：中文分类与英文/俄文分区可选、可筛、标签正确，非法值行为不变。

package featured

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"go.uber.org/zap"

	"forklift-training/internal/testutil"
)

func TestFeaturedEnglishSectionIsolation(t *testing.T) {
	t.Parallel()
	svc, _ := newFeaturedTestSvc(t)
	publish := int16(1)
	create := func(title, category, language, publishedAt string) int {
		t.Helper()
		item, err := svc.Create(FeaturedContentInput{
			Title: title, Category: category, Language: language, Content: title, Status: &publish, PublishedAt: &publishedAt,
		})
		if err != nil {
			t.Fatalf("创建 %s 失败: %v", title, err)
		}
		return item.ContentID
	}
	zhOld := create("中文旧文", "industry", FeaturedLanguageChinese, "2026-01-01T09:00:00+08:00")
	enOld := create("English old", "company", FeaturedLanguageEnglish, "2026-01-02T09:00:00+08:00")
	zhNew := create("中文新文", "company", FeaturedLanguageChinese, "2026-01-03T09:00:00+08:00")
	enNew := create("English new", "company", FeaturedLanguageEnglish, "2026-01-04T09:00:00+08:00")

	publicList, err := svc.GetPublicList(1, 10, "", "")
	if err != nil {
		t.Fatalf("默认公开列表失败: %v", err)
	}
	if publicList.Total != 2 {
		t.Fatalf("默认公开列表应只含 2 篇中文, got %+v", publicList.Items)
	}
	for _, item := range publicList.Items {
		if item.Category == FeaturedCategoryEnglish {
			t.Fatalf("默认公开列表混入英文内容: %+v", item)
		}
	}
	englishList, err := svc.GetPublicList(1, 10, "", FeaturedLanguageEnglish)
	if err != nil || englishList.Total != 2 {
		t.Fatalf("英文公开列表应含 2 篇, got %+v err=%v", englishList.Items, err)
	}

	adminList, err := svc.AdminList(1, 10, FeaturedAdminListQuery{})
	if err != nil || adminList.Total != 2 {
		t.Fatalf("默认管理列表应只含 2 篇中文, got %+v err=%v", adminList.Items, err)
	}
	adminEnglish, err := svc.AdminList(1, 10, FeaturedAdminListQuery{Language: FeaturedLanguageEnglish})
	if err != nil || adminEnglish.Total != 2 {
		t.Fatalf("英文管理列表应含 2 篇, got %+v err=%v", adminEnglish.Items, err)
	}

	zhDetail, err := svc.GetPublicDetail(zhOld, false)
	if err != nil {
		t.Fatalf("中文详情失败: %v", err)
	}
	if zhDetail.Prev == nil || zhDetail.Prev.ContentID != zhNew || zhDetail.Next != nil {
		t.Fatalf("中文上下篇不应串英文: prev=%+v next=%+v", zhDetail.Prev, zhDetail.Next)
	}
	if len(zhDetail.Related) != 0 {
		t.Fatalf("中文相关推荐不应串英文: %+v", zhDetail.Related)
	}

	enDetail, err := svc.GetPublicDetail(enOld, false)
	if err != nil {
		t.Fatalf("英文详情失败: %v", err)
	}
	if enDetail.Prev == nil || enDetail.Prev.ContentID != enNew || enDetail.Next != nil {
		t.Fatalf("英文上下篇不应串中文: prev=%+v next=%+v", enDetail.Prev, enDetail.Next)
	}
	if len(enDetail.Related) != 1 || enDetail.Related[0].ContentID != enNew {
		t.Fatalf("英文相关推荐应只含英文: %+v", enDetail.Related)
	}
}

func TestFeaturedRussianSectionIsolation(t *testing.T) {
	t.Parallel()
	svc, _ := newFeaturedTestSvc(t)
	publish := int16(1)
	create := func(title, category, language, publishedAt string) int {
		t.Helper()
		item, err := svc.Create(FeaturedContentInput{
			Title: title, Category: category, Language: language, Content: title, Status: &publish, PublishedAt: &publishedAt,
		})
		if err != nil {
			t.Fatalf("创建 %s 失败: %v", title, err)
		}
		return item.ContentID
	}
	zh := create("中文文章", "company", FeaturedLanguageChinese, "2026-01-01T09:00:00+08:00")
	en := create("English article", "company", FeaturedLanguageEnglish, "2026-01-02T09:00:00+08:00")
	ruOld := create("Русская старая статья", "company", FeaturedLanguageRussian, "2026-01-03T09:00:00+08:00")
	ruNew := create("Русская новая статья", "company", FeaturedLanguageRussian, "2026-01-04T09:00:00+08:00")

	zhList, err := svc.GetPublicList(1, 10, "", FeaturedLanguageChinese)
	if err != nil || zhList.Total != 1 || zhList.Items[0].ContentID != zh {
		t.Fatalf("中文列表应只含中文, got %+v err=%v", zhList.Items, err)
	}
	enList, err := svc.GetPublicList(1, 10, "", FeaturedLanguageEnglish)
	if err != nil || enList.Total != 1 || enList.Items[0].ContentID != en {
		t.Fatalf("英文列表应只含英文, got %+v err=%v", enList.Items, err)
	}
	ruList, err := svc.GetPublicList(1, 10, "", FeaturedLanguageRussian)
	if err != nil || ruList.Total != 2 {
		t.Fatalf("俄文公开列表应含 2 篇, got %+v err=%v", ruList.Items, err)
	}
	for _, item := range ruList.Items {
		if item.Language != FeaturedLanguageRussian || item.CategoryLabel != "Новости компании" {
			t.Fatalf("俄文列表语言或分类标签错误: %+v", item)
		}
	}

	adminRussian, err := svc.AdminList(1, 10, FeaturedAdminListQuery{Language: FeaturedLanguageRussian})
	if err != nil || adminRussian.Total != 2 {
		t.Fatalf("俄文管理列表应含 2 篇, got %+v err=%v", adminRussian.Items, err)
	}

	ruDetail, err := svc.GetPublicDetail(ruOld, false)
	if err != nil {
		t.Fatalf("俄文详情失败: %v", err)
	}
	if ruDetail.Prev == nil || ruDetail.Prev.ContentID != ruNew || ruDetail.Next != nil {
		t.Fatalf("俄文上下篇不应串中文或英文: prev=%+v next=%+v", ruDetail.Prev, ruDetail.Next)
	}
	if len(ruDetail.Related) != 1 || ruDetail.Related[0].ContentID != ruNew {
		t.Fatalf("俄文相关推荐应只含俄文: %+v", ruDetail.Related)
	}

	if _, err := svc.Create(FeaturedContentInput{Title: "非法俄文分类", Category: "exam", Language: FeaturedLanguageRussian}); !errors.Is(err, ErrFeaturedCategoryInvalid) {
		t.Fatalf("俄文应拒绝中文专属分类, got %v", err)
	}
}

func TestFeaturedCategoryExpansionContract(t *testing.T) {
	t.Parallel()
	testutil.SetTestGinMode()
	db := testutil.NewPostgresDB(t)
	svc := NewService(db, nil, zap.NewNop())

	// 字典：七态齐、标签正确、旧四态一字不动
	for cat, want := range map[string]string{
		"company": "公司动态", "industry": "行业新闻", "product": "产品资讯", "news": "政策法规",
		"exam": "考情", "notice": "公告", FeaturedCategoryEnglish: "英文内容",
	} {
		if got := svc.CategoryLabel(cat); got != want {
			t.Fatalf("分类 %s 标签应为 %s, got %s", cat, want, got)
		}
		if !svc.IsValidCategory(cat) {
			t.Fatalf("分类 %s 应合法", cat)
		}
	}
	if svc.IsValidCategory("nope") {
		t.Fatal("未知分类不应合法")
	}

	// 建两篇新类别内容（一篇考情、一篇公告）
	ids := make([]int, 0, 2)
	for _, cat := range []string{"exam", "notice"} {
		created, err := svc.Create(FeaturedContentInput{
			Title: cat + " 内容", Category: cat, Summary: "摘要", Content: "# 正文",
		})
		if err != nil {
			t.Fatalf("创建 %s 内容失败: %v", cat, err)
		}
		ids = append(ids, created.ContentID)
	}
	// 非法类别仍拒
	if _, err := svc.Create(FeaturedContentInput{Title: "非法", Category: "nope"}); !errors.Is(err, ErrFeaturedCategoryInvalid) {
		t.Fatalf("非法分类应返回 ErrFeaturedCategoryInvalid, got %v", err)
	}

	// 发布走域出口：新类别同样要能发布（不是只测「列表能筛」）
	for _, id := range ids {
		if _, err := svc.Publish(id, nil); err != nil {
			t.Fatalf("发布 %d 失败: %v", id, err)
		}
	}
	res, err := svc.GetPublicList(1, 10, "exam", "")
	if err != nil {
		t.Fatalf("按 exam 取列表失败: %v", err)
	}
	if res.Total != 1 || len(res.Items) != 1 || res.Items[0].CategoryLabel != "考情" {
		t.Fatalf("按 exam 过滤应命中 1 条且标签为考情, got %+v", res.Items)
	}

	// HTTP 面：公开列表按类别筛 + 标签外发
	r := newFeaturedContractEnv(t, db)
	req, _ := http.NewRequest(http.MethodGet, "/api/featured-contents?category=notice", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("公开列表应 200, got %d %s", w.Code, w.Body.String())
	}
	var env struct {
		Data FeaturedContentPageResult `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		t.Fatalf("解析响应失败: %v", err)
	}
	if env.Data.Total != 1 || len(env.Data.Items) != 1 || env.Data.Items[0].CategoryLabel != "公告" {
		t.Fatalf("按 notice 过滤应命中 1 条且标签为公告, got %+v", env.Data.Items)
	}
}
