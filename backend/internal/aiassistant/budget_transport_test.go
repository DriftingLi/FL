package aiassistant

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/cloudwego/eino/schema"
	"go.uber.org/zap"
)

// 思考预算与探针判据的两把锁。
//
// 为什么这两件必须有机检：它们都不是「写错代码」才会坏——`max_tokens` 的取值本身看起来完全
// 合理（评分 1000、章节 2000），而思考 token 与它是同一格预算这件事不会在任何一处报错里露出。
// 表现只是正文变短、JSON 被截断、然后业务侧回落到「AI 评分不可用」。同理，连通性测试只判
// err 时，一条空回复的配置会被判成「连接成功」。

// TestThinkingHeadroomByEffort 档位 → 思考余量。表驱动并逐条给出「为什么是这个数」的语义，
// 反向半边（none 必须为 0）单列，避免整表被一个恒等式掩盖。
func TestThinkingHeadroomByEffort(t *testing.T) {
	cases := []struct {
		effort ReasoningEffort
		want   int
	}{
		{ReasoningNone, 0},
		{ReasoningLow, 4096},
		{"", 8192}, // 空串 = 配置没给，等同 default（思考仍默认开启）
		{ReasoningDefault, 8192},
		{ReasoningMedium, 8192},
		{ReasoningHigh, 8192},
		{ReasoningMax, 16384},
	}
	for _, c := range cases {
		if got := thinkingHeadroom(c.effort); got != c.want {
			t.Fatalf("档位 %q 的思考余量 = %d, want %d", c.effort, got, c.want)
		}
	}
}

// TestEffectiveMaxTokens 可见输出预算 + 余量 → 上送值。三条不变量各有一个用例，
// 其中「callSite<=0 不设限」与「夹到 393216」是真正会被写错的两种边界。
func TestEffectiveMaxTokens(t *testing.T) {
	cases := []struct {
		name     string
		callSite int
		effort   ReasoningEffort
		want     int
	}{
		// 关闭思考：预算原样，不无谓加钱。
		{"none 档不叠加", 1000, ReasoningNone, 1000},
		// 默认档：厂商默认开启思考，所以必须叠加。
		{"default 档叠加", 1000, ReasoningDefault, 9192},
		{"high 档叠加", 2000, ReasoningHigh, 10192},
		{"max 档叠加", 1800, ReasoningMax, 18184},
		// 0 = 调用点没声明上限，语义是「不设限」；退化成「只剩余量」会把不限长变成硬截断。
		{"未声明上限保持不设限", 0, ReasoningHigh, 0},
		{"负数同样视为未声明", -1, ReasoningMax, -1},
		// 超过厂商 384K 上限要夹回去。
		{"超大预算夹到上限", 390000, ReasoningMax, aiMaxOutputTokens},
		{"恰好等于上限", aiMaxOutputTokens - 16384, ReasoningMax, aiMaxOutputTokens},
	}
	for _, c := range cases {
		if got := effectiveMaxTokens(c.callSite, c.effort); got != c.want {
			t.Fatalf("%s: effectiveMaxTokens(%d, %q) = %d, want %d", c.name, c.callSite, c.effort, got, c.want)
		}
	}
}

// TestEffectiveMaxTokensNeverShrinksBudget 反恒等：任何档位下，上送值都不得小于调用点声明的
// 可见输出预算。这条如果失效，等于「开了思考反而更容易被截断」，而那正是要修的缺陷。
func TestEffectiveMaxTokensNeverShrinksBudget(t *testing.T) {
	for _, effort := range []ReasoningEffort{
		"", ReasoningNone, ReasoningDefault, ReasoningLow, ReasoningMedium, ReasoningHigh, ReasoningMax,
	} {
		for _, callSite := range []int{1, 64, 800, 1000, 2000} {
			if got := effectiveMaxTokens(callSite, effort); got < callSite {
				t.Fatalf("档位 %q 把可见预算 %d 压到了 %d：思考余量不能吃掉调用点声明的输出预算",
					effort, callSite, got)
			}
		}
	}
}

// TestCompleteStructuredSendsThinkingHeadroom 端到端：上游真收到的 max_tokens 随档位变化。
// 纯函数测试管不到「接线」，这条走真实 adapter → httptest 上游。
func TestCompleteStructuredSendsThinkingHeadroom(t *testing.T) {
	type wireRequest struct {
		MaxTokens int `json:"max_tokens"`
	}
	requests := make(chan wireRequest, 4)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload wireRequest
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Errorf("解码请求失败: %v", err)
		}
		requests <- payload
		writeStructuredCompletion(t, w)
	}))
	t.Cleanup(server.Close)

	adapter := NewEinoModel(structuredResolverStub{ChatSettings{
		APIKey: "test-key", BaseURL: server.URL, Model: "test-model", Source: "binding:test",
	}}, zap.NewNop()).(*einoAIAdapter)
	schemaJSON := `{"type":"object","additionalProperties":false,"required":["ok"],"properties":{"ok":{"type":"boolean"}}}`
	opts := StructuredCompleteOptions{CompleteOptions: CompleteOptions{MaxTokens: 100}, Timeout: 0}

	for _, tc := range []struct {
		effort ReasoningEffort
		want   int
	}{
		{ReasoningNone, 100},
		{ReasoningDefault, 8292},
		{ReasoningMax, 16484},
	} {
		// 每轮换档位都要换 client：档位在签名里，ensureClient 会重建。
		adapter.resolver = structuredResolverStub{ChatSettings{
			APIKey: "test-key", BaseURL: server.URL, Model: "test-model",
			ReasoningEffort: tc.effort, Source: "binding:test",
		}}
		if _, err := adapter.CompleteStructured(context.Background(), FeatureValuationDraftSuggest,
			[]*schema.Message{schema.UserMessage("test")}, schemaJSON, opts); err != nil {
			t.Fatalf("档位 %q 补全失败: %v", tc.effort, err)
		}
		if got := (<-requests).MaxTokens; got != tc.want {
			t.Fatalf("档位 %q: 上游收到 max_tokens=%d, want %d", tc.effort, got, tc.want)
		}
	}
}
