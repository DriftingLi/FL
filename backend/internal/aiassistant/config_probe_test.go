package aiassistant

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"go.uber.org/zap"

	"forklift-training/internal/testutil"
)

// 连通性测试的判据锁。
//
// 「测试连通性」这个按钮此前只判 err：上游回 200 + 空正文（思考把 token 吃光被截断、
// 或模型对这个端点不响应）时没有任何 error，界面就报「连接成功」。反之，探针只给 10 个
// token 时，部分上游会因预算过小直接报错，把一条好配置判红。两个方向各一条用例。

// writeProbeReply 按给定 content 构造一次 chat completion 响应。
func writeProbeReply(w http.ResponseWriter, content string) {
	w.Header().Set("Content-Type", "application/json")
	finish := "stop"
	body := `{"id":"probe","object":"chat.completion","created":0,"model":"test-model",` +
		`"choices":[{"index":0,"message":{"role":"assistant","content":"` + content + `"},"finish_reason":"` + finish + `"}],` +
		`"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}`
	_, _ = w.Write([]byte(body))
}

// TestTestConfigRejectsEmptyContent 空正文 = 不可用，必须报错（修「假绿」）。
func TestTestConfigRejectsEmptyContent(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeProbeReply(w, "")
	}))
	t.Cleanup(server.Close)

	ctx := context.Background()
	svc := NewConfigService(testutil.NewMemoryDB(t), "test-master-key", zap.NewNop())
	if err := svc.CreateConfig(ctx, "空回复配置", "test-key", server.URL, "deepseek-flash", "", ReasoningDefault, nil); err != nil {
		t.Fatal(err)
	}
	rows, err := svc.ListConfigs(ctx)
	if err != nil || len(rows) != 1 {
		t.Fatalf("读取配置失败: count=%d err=%v", len(rows), err)
	}
	err = svc.TestConfig(ctx, rows[0].ID)
	if err == nil {
		t.Fatal("空正文的配置被判成连通：探针必须把「回了 200 但没有内容」算作失败")
	}
	if !strings.Contains(err.Error(), "未返回内容") {
		t.Fatalf("错误文案应指出是「未返回内容」而不是笼统失败，got: %v", err)
	}
}

// TestTestConfigAcceptsNonEmptyContent 反恒等：正常回了内容必须通过。
// 少了这条，上面那条可以用「永远报错」敷衍过去。
func TestTestConfigAcceptsNonEmptyContent(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeProbeReply(w, "OK")
	}))
	t.Cleanup(server.Close)

	ctx := context.Background()
	svc := NewConfigService(testutil.NewMemoryDB(t), "test-master-key", zap.NewNop())
	if err := svc.CreateConfig(ctx, "正常配置", "test-key", server.URL, "deepseek-flash", "", ReasoningNone, nil); err != nil {
		t.Fatal(err)
	}
	rows, _ := svc.ListConfigs(ctx)
	if err := svc.TestConfig(ctx, rows[0].ID); err != nil {
		t.Fatalf("正常回复的配置不应判失败: %v", err)
	}
}

func TestValuationOutputProbeRequiresNumericTonnage(t *testing.T) {
	t.Setenv("AI_VALUATION_OUTPUT_FORMAT", "json_object")
	for _, tc := range []struct {
		name, reply string
		valid       bool
	}{
		{"numeric", `{"tonnage":3}`, true},
		{"string", `{"tonnage":"3"}`, false},
		{"extra", `{"tonnage":3,"price":5000}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var payload struct {
					ResponseFormat struct {
						Type string `json:"type"`
					} `json:"response_format"`
				}
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload.ResponseFormat.Type != "json_object" {
					t.Errorf("估值探测期望 JSON 模式，got %+v, %v", payload, err)
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]any{"choices": []map[string]any{{
					"message": map[string]string{"role": "assistant", "content": tc.reply}, "finish_reason": "stop",
				}}})
			}))
			t.Cleanup(server.Close)
			ctx := context.Background()
			svc := NewConfigService(testutil.NewMemoryDB(t), "probe-test-key", zap.NewNop())
			if err := svc.CreateConfig(ctx, "探测", "local-test", server.URL, "test-model", "", ReasoningNone, nil); err != nil {
				t.Fatal(err)
			}
			configs, err := svc.ListConfigs(ctx)
			if err != nil || len(configs) != 1 {
				t.Fatalf("读取测试配置: %v", err)
			}
			if err = svc.TestValuationOutput(ctx, configs[0].ID); (err == nil) != tc.valid {
				t.Fatalf("探测结果 %v，valid=%t", err, tc.valid)
			}
		})
	}
}

// TestTestConfigSendsAdequateBudget 探针预算必须容下思考余量。
//
// 反向语义很重要：10 个 token 在思考模式下必然被吃光 ⇒ 正文空 ⇒（修之前）判成成功。
// 这里钉住「上送值 = 探针预算 + 该档位的思考余量」，防止有人把预算改回 10。
func TestTestConfigSendsAdequateBudget(t *testing.T) {
	type wireRequest struct {
		MaxTokens int `json:"max_tokens"`
	}
	requests := make(chan wireRequest, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload wireRequest
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Errorf("解码探针请求失败: %v", err)
		}
		requests <- payload
		writeProbeReply(w, "OK")
	}))
	t.Cleanup(server.Close)

	ctx := context.Background()
	svc := NewConfigService(testutil.NewMemoryDB(t), "test-master-key", zap.NewNop())
	for _, tc := range []struct {
		effort ReasoningEffort
		want   int
	}{
		{ReasoningNone, aiConfigProbeTokens},
		{ReasoningDefault, aiConfigProbeTokens + 8192},
		{ReasoningMax, aiConfigProbeTokens + 16384},
	} {
		name := "探针" + string(tc.effort)
		if err := svc.CreateConfig(ctx, name, "test-key", server.URL, "deepseek-flash", "", tc.effort, nil); err != nil {
			t.Fatal(err)
		}
		rows, _ := svc.ListConfigs(ctx)
		var id int
		for _, r := range rows {
			if r.Name == name {
				id = r.ID
			}
		}
		if err := svc.TestConfig(ctx, id); err != nil {
			t.Fatalf("档位 %q 探针失败: %v", tc.effort, err)
		}
		if got := (<-requests).MaxTokens; got != tc.want {
			t.Fatalf("档位 %q: 探针上送 max_tokens=%d, want %d（探针预算必须叠思考余量，否则思考会吃光正文）",
				tc.effort, got, tc.want)
		}
	}
}
