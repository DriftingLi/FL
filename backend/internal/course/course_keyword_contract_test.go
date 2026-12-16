// 契约测试 #3289：学员端课程列表的 keyword——命中名称或简介、LIKE 元字符按字面、
// 不传时原有过滤/排序/分页一字不变。
//
// 为什么值得单独一条：改造前 CourseListOptions.Keyword 只匹配 name（管理端在用），
// 学员端连参数都没有；两处共用同一个字段后，「名称∪简介」这条口径就同时约束三条读面，
// 只有真跑一次 /api/courses 才能证明学员端确实透传到了查询。
package course

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"forklift-training/internal/config"
	"forklift-training/internal/model"
	"forklift-training/internal/testutil"
)

func TestCourseKeywordContract(t *testing.T) {
	t.Parallel()
	testutil.SetTestGinMode()
	db := testutil.NewMemoryDB(t)
	category := testutil.SeedTrainingCategory(t, db, "搜索分类")

	seed := []struct{ name, desc string }{
		{"液压系统维修", "本课讲液压泵与阀"},
		{"电气基础", "液压知识只作背景介绍"},
		{"100%安全操作", "百分号出现在名称里"},
		{"无关课程", "讲管理流程"},
	}
	for _, s := range seed {
		c := model.Course{Name: s.name, Description: s.desc, CategoryID: &category.ID, Status: 1, CreatedAt: testutil.Now()}
		if err := db.Create(&c).Error; err != nil {
			t.Fatalf("创建课程 %q 失败: %v", s.name, err)
		}
	}

	cfg := &config.Config{JWTSecretKey: "contract-test-secret", AuthCookie: config.AuthCookieConfig{Name: "hrwai_token"}}
	r := newCourseContractRouter(t, db, cfg)

	list := func(query string) (int64, []string) {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, "/api/courses"+query, nil)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("%s 应 200, got %d %s", query, w.Code, w.Body.String())
		}
		var env struct {
			Data CoursePageResult `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
			t.Fatalf("解析 %s 失败: %v", query, err)
		}
		names := make([]string, 0, len(env.Data.Courses))
		for _, c := range env.Data.Courses {
			names = append(names, c.Name)
		}
		return env.Data.Total, names
	}

	// 1. 名称命中。
	if total, names := list("?keyword=" + url.QueryEscape("液压")); total != 2 {
		t.Fatalf("关键词「液压」应命中 2 门（名称 1 + 简介 1），实得 total=%d %v", total, names)
	}

	// 2. 只命中简介也算（上一条已含，这里单证一门）。
	if total, _ := list("?keyword=" + url.QueryEscape("背景介绍")); total != 1 {
		t.Fatalf("关键词「背景介绍」应只命中简介含它的那门，实得 total=%d", total)
	}

	// 3. LIKE 元字符按字面：`%` 不得退化成「匹配全部」。
	if total, names := list("?keyword=" + url.QueryEscape("%")); total != 1 {
		t.Fatalf("关键词「%%」应按字面只命中名称含百分号的那门，实得 total=%d %v（未转义会命中全表）", total, names)
	}

	// 4. 下划线同理。
	if total, names := list("?keyword=" + url.QueryEscape("_")); total != 0 {
		t.Fatalf("关键词「_」应零命中（库里没有下划线），实得 total=%d %v", total, names)
	}

	// 5. 不传 keyword 时行为不变：四门课都在。
	if total, _ := list("?page=1&page_size=12"); total != int64(len(seed)) {
		t.Fatalf("不传 keyword 应返回全部 %d 门，实得 total=%d", len(seed), total)
	}
}
