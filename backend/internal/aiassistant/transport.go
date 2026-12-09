// 模型端口：单一 ModelPort（ADR-0029 T2，#607）。
// Complete（阻塞补全，一次请求一次完整回复）与 Stream（流式回调）合一；端口承载
// 「凭证解析（经注入 resolver）+ client 签名缓存 + 调用 + 超时纪律（120s/300s 单点分化）」；
// prompt 组装、响应解析与持久化是各消费方的真语义，留在原服务。
// eino 为唯一生产 adapter，测试 fake 为第二 adapter（seam 坐实）。
package aiassistant

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	einoopenai "github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	"github.com/eino-contrib/jsonschema"
	"go.uber.org/zap"
)

// ChatSettings AI 配置快照。Source 标识配置来源，便于前端展示与诊断。
// （自 settings_service.go 迁入：AI 域类型归属 AI 域文件。）
type ChatSettings struct {
	APIKey          string          `json:"api_key"`
	BaseURL         string          `json:"base_url"`
	Model           string          `json:"model"`
	ReasoningEffort ReasoningEffort `json:"reasoning_effort"`
	// Temperature 采样温度（nil = 用上游默认）。**只作用于 Stream**：阻塞与结构化调用点的
	// 温度是产品口径（评分 0.3 / 建议 0.1 / 结构化 0），由调用方在 CompleteOptions 里声明，
	// 配置不得覆盖——否则「换个模型」这个配置动作会静默改掉评分与建议的质量。
	// 另注意 deepseek 文档明示 temperature 在思考模式下不生效：与 reasoning_effort != none
	// 同时存在时它是空操作。
	Temperature *float64 `json:"temperature"`
	Source      string   `json:"source"` // "binding:*" | "user:*" | "custom" | "unbound" | "decrypt-failed"
}

// ModelSelector 对话凭证选择子（Stream 路径解析输入）：调用方对「用哪个模型」的纯数据
// 声明（自 StreamChatReq 投影，不含解析知识）；专项单绑定 → Mode 双模式 → 旧
// ModelSource 的优先级与降级全部由 ConfigResolver 实现承载（ADR-0029 决策 2）。
type ModelSelector struct {
	AgentKey      string
	FeatureKey    string        // 专项功能键（管理端单绑定，防绕过最优先）
	Mode          AssistantMode // 通用助手：normal | expert
	ModelSource   string        // 兼容旧： "admin" | "user" | "custom"
	ConfigID      int           // 兼容旧：ModelSource="admin" 时引用管理员配置
	UserModelID   int           // 兼容旧：ModelSource="user" 时引用用户自定义模型
	UserID        int           // 兼容旧：ModelSource="user" 的归属校验
	CustomAPIKey  string        // 兼容旧：ModelSource="custom" 时临时输入
	CustomBaseURL string        // 兼容旧：ModelSource="custom"
	CustomModel   string        // 兼容旧：ModelSource="custom"
}

// ConfigResolver 凭证 resolver 端口（ADR-0029 决策 2 的注入通道）：featureKey/选择子 →
// ChatSettings 的解析内聚在 *ConfigService 单实现，端口两个方法按调用形态取用；
// 解析知识不泄出配置 service。
type ConfigResolver interface {
	// ResolveFeatureSettings 阻塞补全流向：featureKey → 管理端单绑定凭证（空键/未绑定报错）。
	ResolveFeatureSettings(ctx context.Context, featureKey string) (ChatSettings, error)
	// ResolveChatSettings 流式流向：选择子 → 对话凭证（专项单绑定 → 双模式 → 旧来源）。
	ResolveChatSettings(ctx context.Context, sel ModelSelector) (ChatSettings, error)
}

// CompleteOptions Complete 的生成参数（对应原阻塞栈逐调用传入的 maxTokens/temperature；
// 消费方按语义给值：评分 1000/0.3、解析 800/0.5、章节生成 2000/0.5）。
type CompleteOptions struct {
	MaxTokens   int
	Temperature float32
}

// StructuredCompleteOptions 结构化补全参数。Timeout 由调用方明确给出；
// adapter 只做单次 Generate，不继承 Complete 的隐藏重试语义。
type StructuredCompleteOptions struct {
	CompleteOptions
	Timeout time.Duration
}

// ModelPort 单一模型端口（ADR-0029 T2）：阻塞补全与流式回调合一，消费方只面对
// 一套消息类型（eino schema.Message）与一个端口。凭证解析、client 生命周期（签名缓存）、
// 超时与重试等深知识全部藏进 adapter 单点。*einoAIAdapter 为唯一生产 adapter，测试可注入 fake。
// 计量闸门（ADR-0031）作为装饰器挂在本端口上（meteredAIModel）：生产装配
// NewMeteredModel(NewEinoModel(...), meter)，消费方拿到的端口天然过闸。
type ModelPort interface {
	// Complete 阻塞补全：服务评分/解析/章节内容生成等一次请求一次完整回复的调用。
	// featureKey 经注入 resolver 解析绑定配置；生命周期自持（不携带调用方 context，
	// 与原阻塞栈语义一致——章节生成在后台 goroutine 运行、评分不随请求中断）。
	Complete(featureKey string, msgs []*schema.Message, opts CompleteOptions) (string, error)
	// CompleteStructured 单次结构化 Generate：调用方 context 可取消，Timeout 显式封顶，
	// schema 进入响应格式与 client 缓存签名；不重试、不流式、不隐藏第二次消费。
	CompleteStructured(ctx context.Context, featureKey string, msgs []*schema.Message, schemaJSON string, opts StructuredCompleteOptions) (string, error)
	// Stream 流式调用：增量与富事件经 sink 产出，返回累积完整回复与计量产出
	// （*Usage，ADR-0031；免费/未登录/未扣费为 nil，内容错误时不扣费）。
	// 选择子经注入 resolver 解析凭证（调用方只传选择子）；沿用调用方 context（SSE
	// 随请求断连取消是既有语义），超时纪律在 adapter 内单点封顶。
	Stream(ctx context.Context, sel ModelSelector, msgs []*schema.Message, sink StreamSink) (string, *Usage, error)
}

// 超时纪律单点（ADR-0029 决策 3）：阻塞/流式按调用形态在此分化，不再各自为政。
const (
	// aiBlockingTimeout 阻塞补全总时长上限（评分/解析/章节生成等一次请求一次完整回复的调用）。
	aiBlockingTimeout = 120 * time.Second
	// aiStreamTimeout 流式总时长上限：比阻塞宽松（长对话），单点封顶。
	aiStreamTimeout = 300 * time.Second
)

// aiFinishReasonContentFilter 内容审查截断的 finish_reason（eino schema.ResponseMeta 透传）。
const aiFinishReasonContentFilter = "content_filter"

// aiMaxOutputTokens 上游 max_tokens 的硬上限（393216 = 384K）。
// 依据 deepseek Chat Completions 文档：max_tokens 取值 1..384K，超过模型上限的会被截到上限。
// 思考余量叠加后必须夹回这个数，否则超限值在某些上游不是「截到上限」而是直接 400。
const aiMaxOutputTokens = 393216

// thinkingHeadroom 思考 token 的预留量（按档位）。
//
// 为什么必须预留：调用点的 MaxTokens 是**可见输出**预算（评分要 JSON、章节要长文），而
// max_tokens 在思考模式下同时约束思考 token。厂商文档写明「未设置 max_tokens 时，非思考默认
// 8K、思考默认 64K」——也就是说**思考默认是开的**，而本仓把 max_tokens 硬编码成 1000/800/2000，
// 于是思考一开就把可见输出挤光，finish_reason=length、正文被截断甚至为空。`default` 档同样要
// 预留，因为「省略 thinking 且省略 reasoning_effort 时思考默认开启」。
//
// 取值是**保守下限**（只求保住可见输出），不是对齐厂商内部计费：厂商 max 档默认预算 128K，
// 我们只需覆盖到「不把正文挤掉」这一层，预留多了反而白花钱。
//
// 为什么不用 max_completion_tokens：eino 的 ChatModelConfig.MaxTokens 标了 Deprecated 并推荐
// max_completion_tokens，但这是 OpenAI 的口径；deepseek 的 chat-completions 只认 max_tokens、
// 忽略 max_completion_tokens（第三方网关有专门的 fix 记录）。生产目标是 deepseek，换字段等于
// 静默丢参数。将来若接入只认 max_completion_tokens 的上游，在这里按 base_url/模型分方言，而不是
// 全局替换。
func thinkingHeadroom(e ReasoningEffort) int {
	switch e {
	case ReasoningNone:
		return 0
	case ReasoningLow:
		return 4096
	case ReasoningMax:
		return 16384
	default: // "" / default / medium / high
		return 8192
	}
}

// effectiveMaxTokens 把调用点的可见输出预算换算成上送上游的 max_tokens。
// callSite<=0 表示调用点未声明上限（语义是「不设限」），此时原样返回 0 交给上游默认，
// 不能退化成「只剩余量」——那会把不限长变成一次几 K 的硬截断。
func effectiveMaxTokens(callSite int, e ReasoningEffort) int {
	if callSite <= 0 {
		return callSite
	}
	total := callSite + thinkingHeadroom(e)
	if total > aiMaxOutputTokens {
		return aiMaxOutputTokens
	}
	return total
}

// aiBlockingContext 阻塞补全超时纪律包装单点（Complete 唯一消费）。
func aiBlockingContext() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), aiBlockingTimeout)
}

// einoAIAdapter 单一生产 adapter（ADR-0029 T2）：eino ChatModel 同时承载 Generate 与 Stream。
// 凭证解析经注入 resolver；client 签名缓存收敛于此（阻塞/流式同一签名复用同一 client，
// 流式不再每请求重建——原两副面孔的单点归一）。
type einoAIAdapter struct {
	resolver         ConfigResolver
	logger           *zap.Logger
	structuredFormat string

	mu        sync.Mutex            // 保护 client 重建并发安全
	client    *einoopenai.ChatModel // 当前签名的 eino client
	clientSig string                // "key|url|model" 签名，用于检测配置变化
}

// NewEinoModel 构建唯一生产 adapter（deps.go 构建一次，注入全部 AI 消费服务，
// 使阻塞/流式共享同一 client 缓存）。返回接口：caller 只依赖 ModelPort，
// adapter 类型保持未导出（seam 收口在 port）。
func NewEinoModel(resolver ConfigResolver, logger *zap.Logger) ModelPort {
	return &einoAIAdapter{resolver: resolver, logger: logger, structuredFormat: strings.TrimSpace(os.Getenv("AI_VALUATION_OUTPUT_FORMAT"))}
}

var _ ModelPort = (*einoAIAdapter)(nil)

// Complete 阻塞补全（ModelPort 实现）：120s 超时纪律 → resolver 解析 → 签名缓存取 client
// → eino Generate，重试 2 次（错误文案与重试节奏与原阻塞栈逐字一致）。
func (a *einoAIAdapter) Complete(featureKey string, msgs []*schema.Message, opts CompleteOptions) (string, error) {
	ctx, cancel := aiBlockingContext()
	defer cancel()

	mc, err := a.resolver.ResolveFeatureSettings(ctx, featureKey)
	if err != nil {
		return "", err
	}
	chatModel, err := a.ensureClient(ctx, mc, featureKey)
	if err != nil {
		return "", fmt.Errorf("构建模型失败: %w", err)
	}

	genOpts := []model.Option{
		model.WithMaxTokens(effectiveMaxTokens(opts.MaxTokens, mc.ReasoningEffort)),
		model.WithTemperature(opts.Temperature),
	}
	for attempt := 1; attempt <= 2; attempt++ {
		resp, err := chatModel.Generate(ctx, msgs, genOpts...)
		if err != nil {
			a.logger.Error("AI call failed", zap.Int("attempt", attempt), zap.Error(err))
			if attempt == 2 {
				return "", err
			}
			time.Sleep(time.Second)
			continue
		}
		content, finishReason := responseContent(resp)
		if content == "" {
			if finishReason == aiFinishReasonContentFilter {
				return "", nil
			}
			if attempt == 2 {
				return "", nil
			}
			time.Sleep(time.Second)
			continue
		}
		return content, nil
	}
	return "", nil
}

// CompleteStructured 单次结构化 Generate。严格 schema 同时作为上游 response_format
// 与本地 client 签名的一部分；任何失败原样返回，绝不重试。
func (a *einoAIAdapter) CompleteStructured(ctx context.Context, featureKey string, msgs []*schema.Message, schemaJSON string, opts StructuredCompleteOptions) (_ string, resultErr error) {
	if strings.TrimSpace(schemaJSON) == "" || !json.Valid([]byte(schemaJSON)) {
		return "", errors.New("结构化补全 schema 必须是有效 JSON")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	timeout := opts.Timeout
	if timeout <= 0 {
		timeout = aiBlockingTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	mc, err := a.resolver.ResolveFeatureSettings(ctx, featureKey)
	if err != nil {
		return "", err
	}
	started := time.Now()
	agent, configured := "valuation", a.structuredFormat
	if featureKey == FeaturePortalProductTranslate {
		agent, configured = "portal_product", ""
	}
	defer func() { a.recordModelCall(agent, featureKey, mc.Model, started, resultErr) }()
	format, err := structuredOutputFormat(mc.BaseURL, configured)
	if err != nil {
		return "", err
	}
	schemaForClient := schemaJSON
	if format == "json_object" {
		schemaForClient = jsonObjectFormat
	}
	chatModel, err := a.ensureClient(ctx, mc, featureKey, schemaForClient)
	if err != nil {
		return "", fmt.Errorf("构建模型失败: %w", err)
	}
	resp, err := chatModel.Generate(ctx, msgs,
		model.WithMaxTokens(effectiveMaxTokens(opts.MaxTokens, mc.ReasoningEffort)),
		model.WithTemperature(opts.Temperature),
	)
	if err != nil {
		return "", err
	}
	content, reason := responseContent(resp)
	if reason != "" && reason != "stop" {
		return "", fmt.Errorf("%w: %s", ErrIncompleteModelOutput, reason)
	}
	if content == "" {
		return "", ErrEmptyModelOutput
	}
	return content, nil
}

// Stream 流式调用（ModelPort 实现）：300s 超时纪律 → resolver 解析 → 签名缓存取 client
// → eino Stream → Recv 收集循环单点（错误文案与原流式栈逐字一致）。裸传输不产生计量产出
// （闸门在 meteredAIModel 装饰器内）。
func (a *einoAIAdapter) Stream(ctx context.Context, sel ModelSelector, msgs []*schema.Message, sink StreamSink) (_ string, _ *Usage, resultErr error) {
	ctx, cancel := context.WithTimeout(ctx, aiStreamTimeout)
	defer cancel()
	mc, err := a.resolver.ResolveChatSettings(ctx, sel)
	if err != nil {
		return "", nil, err
	}
	started := time.Now()
	defer func() { a.recordModelCall(sel.AgentKey, sel.FeatureKey, mc.Model, started, resultErr) }()
	chatModel, err := a.ensureClient(ctx, mc, sel.FeatureKey)
	if err != nil {
		return "", nil, fmt.Errorf("构建模型失败: %w", err)
	}
	streamOpts := streamGenOptions(mc.Temperature)
	reader, err := chatModel.Stream(ctx, msgs, streamOpts...)
	if err != nil {
		return "", nil, fmt.Errorf("调用模型失败: %w", err)
	}
	content, err := collectStreamReader(reader, sink)
	if err != nil {
		return content, nil, fmt.Errorf("流式接收失败: %w", err)
	}
	return content, nil, nil
}

// ensureClient 检查凭证签名是否变化，必要时重建 eino client（阻塞/流式共用，签名缓存单点）。
// 锁内调用 newEinoChatModel 的安全性前提：eino NewChatModel 是纯构造（装配 config，无 IO/
// 无拨号），持锁构建只串行化轻量对象创建；若未来该构建引入 IO，须先移出临界区。
func (a *einoAIAdapter) ensureClient(ctx context.Context, cur ChatSettings, featureKey string, structuredSchema ...string) (*einoopenai.ChatModel, error) {
	schemaJSON := ""
	if len(structuredSchema) > 0 {
		schemaJSON = structuredSchema[0]
	}
	schemaSum := sha256.Sum256([]byte(schemaJSON))
	// 温度不进签名：它是 per-call option（streamGenOptions），装配在 ChatModelConfig 之外的调用
	// 参数里，换温度不需要重建 client。
	sig := cur.APIKey + "|" + cur.BaseURL + "|" + cur.Model + "|effort:" + string(cur.ReasoningEffort) + "|schema:" + hex.EncodeToString(schemaSum[:])

	a.mu.Lock()
	defer a.mu.Unlock()
	if sig == a.clientSig && a.client != nil {
		return a.client, nil
	}
	cli, err := newEinoChatModel(ctx, cur, schemaJSON)
	if err != nil {
		return nil, err
	}
	a.client = cli
	a.clientSig = sig
	a.logger.Info("AI client 已重建", zap.String("base_url", cur.BaseURL), zap.String("model", cur.Model), zap.String("source", cur.Source), zap.String("feature", featureKey))
	return cli, nil
}

// responseContent 提取 eino Generate 响应的正文与 finish_reason（空响应防御）。
func responseContent(resp *schema.Message) (content, finishReason string) {
	if resp == nil {
		return "", ""
	}
	if resp.ResponseMeta != nil {
		finishReason = resp.ResponseMeta.FinishReason
	}
	return strings.TrimSpace(resp.Content), finishReason
}

// newEinoChatModel eino client 构建单点（adapter 签名缓存与 TestConfig 共用）。
func newEinoChatModel(ctx context.Context, mc ChatSettings, structuredSchema ...string) (*einoopenai.ChatModel, error) {
	config := &einoopenai.ChatModelConfig{
		APIKey:  mc.APIKey,
		BaseURL: mc.BaseURL,
		Model:   mc.Model,
	}
	configureReasoning(config, mc.ReasoningEffort)
	if len(structuredSchema) > 0 && structuredSchema[0] == jsonObjectFormat {
		config.ResponseFormat = &einoopenai.ChatCompletionResponseFormat{Type: "json_object"}
	} else if len(structuredSchema) > 0 && structuredSchema[0] != "" {
		var parsed jsonschema.Schema
		if err := json.Unmarshal([]byte(structuredSchema[0]), &parsed); err != nil {
			return nil, fmt.Errorf("解析结构化 schema 失败: %w", err)
		}
		config.ResponseFormat = &einoopenai.ChatCompletionResponseFormat{
			Type: einoopenai.ChatCompletionResponseFormatTypeJSONSchema,
			JSONSchema: &einoopenai.ChatCompletionResponseFormatJSONSchema{
				Name: "structured_response", Strict: true, JSONSchema: &parsed,
			},
		}
	}
	return einoopenai.NewChatModel(ctx, config)
}

var (
	ErrIncompleteModelOutput = errors.New("模型回复未完成，请重试")
	ErrEmptyModelOutput      = errors.New("模型未返回内容，请重试")
)

const jsonObjectFormat = "json_object"

func (a *einoAIAdapter) recordModelCall(agent, feature, providerModel string, started time.Time, err error) {
	status := "done"
	switch {
	case errors.Is(err, ErrIncompleteModelOutput):
		status = "incomplete"
	case errors.Is(err, ErrEmptyModelOutput):
		status = "empty"
	case errors.Is(err, context.DeadlineExceeded):
		status = "timeout"
	case errors.Is(err, context.Canceled):
		status = "canceled"
	case err != nil:
		status = "unavailable"
	}
	a.logger.Info("AI 调用结束", zap.String("agent", agent), zap.String("feature", feature),
		zap.String("model", providerModel), zap.String("status", status), zap.Duration("elapsed", time.Since(started)))
}

func structuredOutputFormat(baseURL, configured string) (string, error) {
	switch configured {
	case "json_schema", jsonObjectFormat:
		return configured, nil
	case "":
		endpoint, err := url.Parse(baseURL)
		if err == nil && strings.EqualFold(endpoint.Hostname(), "api.deepseek.com") {
			return jsonObjectFormat, nil
		}
		return "json_schema", nil
	default:
		return "", errors.New("估值结构化输出格式配置无效")
	}
}

func configureReasoning(config *einoopenai.ChatModelConfig, effort ReasoningEffort) {
	if effort == "" || effort == ReasoningDefault {
		return
	}
	modelName := strings.ToLower(config.Model[strings.LastIndexByte(config.Model, '/')+1:])
	if strings.HasPrefix(modelName, "deepseek-") {
		thinking := map[string]string{"type": "enabled"}
		config.ExtraFields = map[string]any{"thinking": thinking}
		if effort == ReasoningNone {
			thinking["type"] = "disabled"
			return
		}
		if effort == ReasoningMedium {
			effort = ReasoningHigh
		}
	} else if effort == ReasoningMax {
		effort = "xhigh"
	}
	config.ReasoningEffort = einoopenai.ReasoningEffortLevel(effort)
}

// streamGenOptions 对话流的逐次生成参数。
//
// 只有温度这一格，且**只有配置显式给了值才追加**：nil 时一条 option 都不传，让上游用它的默认
// （deepseek 默认 1.0）。不能传 0 当「未配置」——0 是合法的确定性采样值，会把用户配置的默认
// 悄悄变成「死板」。
func streamGenOptions(temperature *float64) []model.Option {
	if temperature == nil {
		return nil
	}
	return []model.Option{model.WithTemperature(float32(*temperature))}
}

// collectStreamReader 流式接收循环单点：EOF 正常结束，增量经 sink.OnChunk 产出，返回累积内容
// （错误时返回已累积的部分内容，与既有语义一致）。reader 由此统一关闭。
func collectStreamReader(reader *schema.StreamReader[*schema.Message], sink StreamSink) (string, error) {
	defer reader.Close()
	var sb strings.Builder
	reason := ""
	for {
		msg, err := reader.Recv()
		if errors.Is(err, io.EOF) {
			if reason != "" && reason != "stop" {
				return sb.String(), fmt.Errorf("%w: %s", ErrIncompleteModelOutput, reason)
			}
			if strings.TrimSpace(sb.String()) == "" {
				return "", ErrEmptyModelOutput
			}
			return sb.String(), nil
		}
		if err != nil {
			return sb.String(), err
		}
		if msg != nil && msg.ResponseMeta != nil && msg.ResponseMeta.FinishReason != "" {
			reason = msg.ResponseMeta.FinishReason
		}
		if msg != nil && msg.Content != "" {
			sb.WriteString(msg.Content)
			if sink != nil {
				sink.OnChunk(msg.Content)
			}
		}
	}
}
