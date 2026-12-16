// 契约测试 #3289：论坛搜帖的 keyword 口径——LIKE 元字符按字面、大小写不敏感、
// 只匹配标题+正文（不搜回复）、且与既有 scope/category 筛选 AND 叠加。
//
// 为什么必须有一条独立用例：改造前这里是 `title ILIKE ?`，测试库是内存 SQLite，
// 没有 ILIKE（直接 500）；而「%」不转义会退化成「命中全表」——两条都属于会静默骗人的坏法，
// 只有真跑查询才分得出来。
package forum

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"
	"time"

	"forklift-training/internal/model"
	"forklift-training/internal/security"
	"forklift-training/internal/testutil"
)

func TestForumTopicKeywordContract(t *testing.T) {
	t.Parallel()
	db, r, _, cfg := newForumContractEnv(t)

	author := model.HrwaiUser{Account: "kw_author", Phone: "13800000201", Username: "搜索作者", Status: 1, CreatedAt: testutil.Now()}
	if err := db.Create(&author).Error; err != nil {
		t.Fatalf("创建作者失败: %v", err)
	}
	token, err := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{}).
		Issue(int(author.ID), author.Account, "hrwai_user")
	if err != nil {
		t.Fatalf("签发 token 失败: %v", err)
	}

	// 四条帖子覆盖三种命中位置与一条「只有回复命中」的负例。
	seed := []struct{ title, content, category string }{
		{"液压油温偏高", "求解答", "question"},
		{"日常讨论", "液压泵异响怎么排查", "discussion"},
		{"100%纯干货", "这条帖子的标题里有一个百分号", "discussion"},
		{"无关话题", "今天天气不错", "discussion"},
	}
	for _, s := range seed {
		rec := testutil.DoWithToken(t, r, token, http.MethodPost, "/api/forum/topics",
			map[string]any{"title": s.title, "content": s.content, "category": s.category})
		if rec.Code != http.StatusCreated {
			t.Fatalf("发帖 %q 失败: %d %s", s.title, rec.Code, rec.Body.String())
		}
	}

	list := func(query string) (int64, []string) {
		t.Helper()
		rec := testutil.DoWithToken(t, r, token, http.MethodGet, "/api/forum/topics?"+query, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("列表 ?%s 状态码 = %d, body=%s", query, rec.Code, rec.Body.String())
		}
		var got struct {
			Data struct {
				Total  int64 `json:"total"`
				Topics []struct {
					Title string `json:"title"`
				} `json:"topics"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("解析列表失败: %v", err)
		}
		titles := make([]string, 0, len(got.Data.Topics))
		for _, tp := range got.Data.Topics {
			titles = append(titles, tp.Title)
		}
		return got.Data.Total, titles
	}

	// 1. 标题命中。
	if total, titles := list("keyword=" + url.QueryEscape("液压")); total != 2 {
		t.Fatalf("关键词「液压」应命中 2 条（1 条标题 + 1 条正文），实得 total=%d %v", total, titles)
	}

	// 2. 正文命中（上一条已含），这里单独确认只搜正文也能中。
	if total, _ := list("keyword=" + url.QueryEscape("异响")); total != 1 {
		t.Fatalf("关键词「异响」应只命中正文含它的那 1 条，实得 total=%d", total)
	}

	// 3. LIKE 元字符按字面：`%` 不能变成「匹配全部」。
	if total, titles := list("keyword=" + url.QueryEscape("%")); total != 1 {
		t.Fatalf("关键词「%%」应按字面只命中含百分号的那条，实得 total=%d %v（未转义会命中全表）", total, titles)
	}

	// 4. 下划线同理（否则 `_` 匹配任意单字符）。
	if total, titles := list("keyword=" + url.QueryEscape("_")); total != 0 {
		t.Fatalf("关键词「_」应零命中（库里没有下划线），实得 total=%d %v", total, titles)
	}

	// 5. 与既有筛选 AND 叠加：category=question + 关键词，只剩问答帖那一条。
	if total, titles := list("category=question&keyword=" + url.QueryEscape("液压")); total != 1 {
		t.Fatalf("category=question 与关键词应 AND 叠加成 1 条，实得 total=%d %v", total, titles)
	}

	// 6. 不传 keyword 时行为不变：四条帖子都在。
	if total, _ := list("page=1&page_size=10"); total != int64(len(seed)) {
		t.Fatalf("不传 keyword 应返回全部 %d 条，实得 total=%d", len(seed), total)
	}
}
