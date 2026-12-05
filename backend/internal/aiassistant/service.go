// 实现业务服务层。
// 本文件：AI 助手模块（会话管理 + eino 流式对话）。
package aiassistant

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"strings"
	"time"

	"go.uber.org/zap"

	"github.com/cloudwego/eino/schema"
	"gorm.io/gorm"

	"forklift-training/internal/filestore"
	"forklift-training/internal/model"
	"forklift-training/internal/security"
)

// 功能系统提示词与 featureSystemPrompt 均为注册表派生面，单点在 feature_registry.go
// （ADR-0030 决策 1：功能声明知识 = 一张表）。

// UserModelDTO 用户自定义模型展示对象（api_key 脱敏）。
type UserModelDTO struct {
	ID              int             `json:"id"`
	Name            string          `json:"name"`
	APIKey          string          `json:"api_key"` // 脱敏后的 API Key
	BaseURL         string          `json:"base_url"`
	Model           string          `json:"model"`
	ReasoningEffort ReasoningEffort `json:"reasoning_effort"`
	Temperature     *float64        `json:"temperature" extensions:"x-nullable"`
	CreatedAt       time.Time       `json:"created_at"`
	UpdatedAt       time.Time       `json:"updated_at"`
}

// SaveUserModelReq 创建/更新用户自定义模型请求。
// 整行 UPSERT（不是增量补丁）：省略的字段会落成零值/NULL，所以温度这里用一级指针即可
// ——nil 表示存 NULL（用上游默认），不存在「不改」这一档。
type SaveUserModelReq struct {
	ID              int             `json:"id"` // 0 表示新建，>0 表示更新
	Name            string          `json:"name"`
	APIKey          string          `json:"api_key"`
	BaseURL         string          `json:"base_url"`
	Model           string          `json:"model"`
	ReasoningEffort ReasoningEffort `json:"reasoning_effort"`
	Temperature     *float64        `json:"temperature"`
}

// AIChatSessionDTO 会话展示对象。
type AIChatSessionDTO struct {
	AgentKey   string    `json:"agent_key,omitempty" extensions:"x-optional"`
	ID         int       `json:"id"`
	Title      string    `json:"title"`
	ModelName  string    `json:"model_name"`
	FeatureKey string    `json:"feature_key"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

// AIChatMessageMeta 单条助手消息的能力徽章与端到端耗时（v2 `done` 载荷的持久化形态，票 2245/2242）。
//
// 与 transport 层的 DiagnosisMeta 是同一份 JSON 形状的两个用途：那个住在 ctx 里、只为当次
// 响应服务；这个住在 DTO 里、要能跨会话回放。分开命名是因为它们的生命周期不同——
// ctx 容器随请求消失，DTO 要进数据库。
type AIChatMessageMeta struct {
	Badges  []DiagnosisBadge `json:"badges" nullability:"nonnil"` // 命中才出现的徽章；本次没命中时是空集而不是 null
	Elapsed float64          `json:"elapsed"`                     // 端到端耗时（秒，上游原始精度）
}

// AIChatMessageDTO 消息展示对象。
//
// meta 是**指针而非集合字段**，故它不带 nullability 标签：可空性锁（判据 3/4/5）只管集合，
// 硬登记进 nullableOutlets 会被「不在射程内声明 nullable 的字段集里」当场判红。它的缺席形状
// 由 ai_assistant_contract_test.go 的「无元数据消息 meta 为 null」一条实证。
type AIChatMessageDTO struct {
	ID                 int                `json:"id"`
	Role               string             `json:"role"`
	Content            string             `json:"content"`
	FeatureKey         string             `json:"feature_key,omitempty" extensions:"x-optional"`
	ValuationOperation string             `json:"valuation_operation,omitempty" extensions:"x-optional"`
	Images             []string           `json:"images" extensions:"x-nullable" nullability:"nullable"`  // 用户消息附带的图片 URL（无图时键在、值为 null）
	Sources            []DiagnosisSource  `json:"sources" extensions:"x-nullable" nullability:"nullable"` // 助手消息的诊断来源（T5 历史回放；无来源时键在、值为 null）
	Meta               *AIChatMessageMeta `json:"meta" extensions:"x-nullable"`                           // 助手消息的能力徽章与耗时（票 2245；非诊断消息与存量行为 null）
	CreatedAt          time.Time          `json:"created_at"`
}

// AISessionRenameResultDTO 会话重命名响应（PATCH /ai-assistant/sessions/{id}/title：
// 原 handler 内联 map[string]string{"message":…} 定型，序列化字节不变）。
type AISessionRenameResultDTO struct {
	Message string `json:"message"`
}

// AIImageUploadResultDTO 对话图片上传响应（POST /ai-assistant/upload-image：
// 原 handler 内联 gin.H{"url":…} 定型，序列化字节不变）。
type AIImageUploadResultDTO struct {
	URL string `json:"url"`
}

// AssistantMode AI 助手模式（隐藏底层模型，对用户仅暴露双模式）。
type AssistantMode string

const (
	ModeNormal AssistantMode = "normal"
	ModeExpert AssistantMode = "expert"
)

// AIAssistantModeModels 双模式可用模型（按普通/专家分别返回，null 表示未绑定）。
type AIAssistantModeModels struct {
	Normal *ModelOption `json:"normal" extensions:"x-nullable"`
	Expert *ModelOption `json:"expert" extensions:"x-nullable"`
}

// StreamChatReq 流式对话请求。
// 专项功能：FeatureKey=fault_consult 等（管理端单绑定模型）；
// 通用助手：Mode=normal|expert（隐藏底层模型，推荐）；兼容旧前端：ModelSource=admin|user|custom + ConfigID
type StreamChatReq struct {
	AgentKey      string        `json:"agent_key,omitempty" extensions:"x-optional"`
	SessionID     int           `json:"session_id"`     // 可选，登录用户指定会话
	FeatureKey    string        `json:"feature_key"`    // 专项功能键（空/"ai_assistant"=通用对话；专项功能走单绑定模型）
	Mode          AssistantMode `json:"mode"`           // 通用助手：normal | expert
	ModelSource   string        `json:"model_source"`   // 兼容旧： "admin" | "user" | "custom"
	ConfigID      int           `json:"config_id"`      // 兼容旧：ModelSource="admin" 时引用管理员配置
	UserModelID   int           `json:"user_model_id"`  // 兼容旧：ModelSource="user" 时引用用户自定义模型
	CustomAPIKey  string        `json:"custom_api_key"` // 兼容旧：ModelSource="custom" 时临时输入
	CustomBaseURL string        `json:"custom_base_url"`
	CustomModel   string        `json:"custom_model"`
	// Brand/Model 智能维修诊断（fault_diagnosis）专用可选参数：品牌/车型过滤。
	// v2 单轨后**无消费方**（v2 请求体只有 content 一个文本通道，组句责任在 Web 前端）——
	// 保留字段只为不动已发布的前端契约；通用对话历来忽略。
	Brand    string          `json:"brand,omitempty"`
	Model    string          `json:"model,omitempty"`
	Messages []StreamMessage `json:"messages"`
}

// StreamMessage 对话请求体里的一条消息（具名类型：计费口径的 DTO adapter 需要它，
// 且具名后 swagger 能给出可引用的定义）。
type StreamMessage struct {
	Role    string   `json:"role"`
	Content string   `json:"content"`
	Images  []string `json:"images"` // 用户消息附带的图片 URL（仅最后一条用户消息生效）
}

// Service AI 助手模块服务。
type Service struct {
	db          *gorm.DB
	aiConfigSvc *ConfigService
	fileSvc     *filestore.FileStore // 图片上传/读取（多模态对话）
	secretKey   string               // 用于加密用户自定义 API Key 的主密钥（SECRET_KEY）
	logger      *zap.Logger
	port        ModelPort // 单一模型端口（与阻塞侧共享同一 adapter，ADR-0029 T2；测试可注入 fake）
}

// NewService 构造 Service。port 为单一模型端口
// （NewEinoModel 产物与阻塞侧共享同一 client 缓存），必须非 nil：构造期注入是不变量。
func NewService(db *gorm.DB, aiConfigSvc *ConfigService, fileSvc *filestore.FileStore, secretKey string, logger *zap.Logger, port ModelPort) *Service {
	return &Service{db: db, aiConfigSvc: aiConfigSvc, fileSvc: fileSvc, secretKey: secretKey, logger: logger, port: port}
}

// ListPublicModels 返回管理员绑定到 AI 助手功能的可用配置列表（不含 api_key）。
// 兼容旧前端：优先返回 normal/expert 双绑定的配置；若未配置则回退到遗留 ai_assistant 多绑定。
func (s *Service) ListPublicModels(ctx context.Context) ([]ModelOption, error) {
	modes, err := s.ListAssistantModes(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]ModelOption, 0, 2)
	if modes.Normal != nil {
		out = append(out, *modes.Normal)
	}
	if modes.Expert != nil {
		out = append(out, *modes.Expert)
	}
	if len(out) > 0 {
		return out, nil
	}
	// 回退：旧 ai_assistant 多绑定
	cfgs, err := s.aiConfigSvc.ListConfigsForFeature(ctx, FeatureAIAssistant)
	if err != nil {
		return nil, err
	}
	for _, c := range cfgs {
		out = append(out, ModelOption{ID: c.ID, Name: c.Name, Model: c.Model, BaseURL: c.BaseURL})
	}
	return out, nil
}

// ListAssistantModes 返回双模式（普通/专家）分别绑定的配置（不含 api_key），新前端专用。
// 降级阶梯在 ConfigService.ResolveAssistantPair 单点。
func (s *Service) ListAssistantModes(ctx context.Context) (AIAssistantModeModels, error) {
	var res AIAssistantModeModels
	normal, expert, err := s.aiConfigSvc.ResolveAssistantPair(ctx)
	if err != nil {
		return res, err
	}
	if normal != nil {
		res.Normal = &ModelOption{ID: normal.ID, Name: normal.Name, Model: normal.Model, BaseURL: normal.BaseURL}
	}
	if expert != nil {
		res.Expert = &ModelOption{ID: expert.ID, Name: expert.Name, Model: expert.Model, BaseURL: expert.BaseURL}
	}
	return res, nil
}

// ListUserModels 返回登录用户的自定义模型列表（api_key 脱敏）。
func (s *Service) ListUserModels(ctx context.Context, userID int) ([]UserModelDTO, error) {
	var rows []model.AIUserModel
	if err := s.db.WithContext(ctx).Where("user_id = ?", userID).Order("id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]UserModelDTO, len(rows))
	for i, r := range rows {
		key, err := security.DecryptSecret(r.APIKey, s.secretKey)
		if err != nil {
			s.logger.Warn("ListUserModels 解密 API Key 失败，按原样脱敏展示", zap.Int("id", r.ID), zap.Error(err))
			key = r.APIKey
		}
		out[i] = UserModelDTO{
			ID: r.ID, Name: r.Name, APIKey: MaskKey(key),
			BaseURL: r.BaseURL, Model: r.Model,
			ReasoningEffort: ReasoningEffort(r.ReasoningEffort), Temperature: r.Temperature,
			CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		}
	}
	return out, nil
}

// SaveUserModel UPSERT 用户自定义模型（同用户同 model 唯一）。
func (s *Service) SaveUserModel(ctx context.Context, userID int, req SaveUserModelReq) error {
	// 唯一性校验：同用户同 model 只能有一个
	var count int64
	q := s.db.WithContext(ctx).Model(&model.AIUserModel{}).
		Where("user_id = ? AND model = ?", userID, req.Model)
	if req.ID > 0 {
		q = q.Where("id <> ?", req.ID)
	}
	if err := q.Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return fmt.Errorf("已存在使用模型 %q 的自定义配置", req.Model)
	}

	encKey, err := security.EncryptSecret(req.APIKey, s.secretKey)
	if err != nil {
		return fmt.Errorf("加密 API Key 失败: %w", err)
	}
	// 归一要在写库前做：这两条路径用的是 map / 显式字段，GORM 的「零值走列默认」不生效，
	// 空串会直接撞上 CHECK (reasoning_effort IN (...))。
	effort := string(req.ReasoningEffort.orDefault())

	if req.ID > 0 {
		// 更新
		updates := map[string]any{
			"name": req.Name, "api_key": encKey,
			"base_url": req.BaseURL, "model": req.Model,
			"reasoning_effort": effort,
			"temperature":      req.Temperature,
			"updated_at":       time.Now(),
		}
		res := s.db.WithContext(ctx).Model(&model.AIUserModel{}).
			Where("id = ? AND user_id = ?", req.ID, userID).Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	}
	// 新建
	row := model.AIUserModel{
		UserID: userID, Name: req.Name, APIKey: encKey,
		BaseURL: req.BaseURL, Model: req.Model,
		ReasoningEffort: effort,
		Temperature:     req.Temperature,
	}
	return s.db.WithContext(ctx).Create(&row).Error
}

// DeleteUserModel 删除用户自定义模型（校验归属）。
func (s *Service) DeleteUserModel(ctx context.Context, userID, modelID int) error {
	res := s.db.WithContext(ctx).Where("id = ? AND user_id = ?", modelID, userID).
		Delete(&model.AIUserModel{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// CreateSession 创建会话（需登录）。featureKey 为空时归入通用 AI 助手。
func (s *Service) CreateSession(ctx context.Context, userID int, title, modelName, featureKey string, agentKeys ...string) (*AIChatSessionDTO, error) {
	if title == "" {
		title = "新会话"
	}
	if featureKey == "" {
		featureKey = FeatureAIAssistant
	}
	row := model.AIChatSession{UserID: userID, Title: title, ModelName: modelName, FeatureKey: featureKey}
	agentKey := ""
	if len(agentKeys) > 0 && agentKeys[0] != "" {
		agentKey = agentKeys[0]
		row.AgentKey = &agentKey
		row.FeatureKey = WorkspaceSessionKey
	}
	if err := s.db.WithContext(ctx).Create(&row).Error; err != nil {
		return nil, err
	}
	return &AIChatSessionDTO{
		ID: row.ID, Title: row.Title, ModelName: row.ModelName, FeatureKey: row.FeatureKey, AgentKey: agentKey,
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
	}, nil
}

// RenameSession 修改会话标题（校验归属）。
// 标题长度限制 100 字符；非空校验。
func (s *Service) RenameSession(ctx context.Context, userID, sessionID int, title string) error {
	title = strings.TrimSpace(title)
	if title == "" {
		return errors.New("标题不能为空")
	}
	if r := []rune(title); len(r) > 100 {
		return errors.New("标题不能超过 100 字符")
	}
	res := s.db.WithContext(ctx).Model(&model.AIChatSession{}).
		Where("id = ? AND user_id = ?", sessionID, userID).
		Update("title", title)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// autoTitleTriggerThreshold 自动命名的标题触发值。
// 仅当会话标题等于该值时（即从未被 AI 命名或用户重命名过），首次对话后才会自动生成标题。
const autoTitlePlaceholder = "新会话"

// maybeGenerateSessionTitle 异步生成会话标题。
// 仅当会话标题为占位符 "新会话" 时才生成；已被 AI 命名或用户手动改名后不再覆盖。
// 失败仅记录日志，不影响主流程。
func (s *Service) maybeGenerateSessionTitle(ctx context.Context, userID, sessionID int, sel ModelSelector) {
	// 查询会话，校验归属和标题
	var session model.AIChatSession
	if err := s.db.WithContext(ctx).
		Where("id = ? AND user_id = ?", sessionID, userID).
		Limit(1).Find(&session).Error; err != nil {
		s.logger.Warn("自动命名：查询会话失败", zap.Int("session_id", sessionID), zap.Error(err))
		return
	}
	if session.ID == 0 {
		return
	}
	// 仅当标题为占位符时才生成（已被命名或用户手动改名后不再覆盖）
	if session.Title != autoTitlePlaceholder {
		return
	}

	// 拉取首条用户消息作为生成依据
	var userMsg model.AIChatMessage
	if err := s.db.WithContext(ctx).
		Where("session_id = ? AND role = ?", sessionID, "user").
		Order("created_at ASC").Limit(1).Find(&userMsg).Error; err != nil {
		s.logger.Warn("自动命名：查询用户消息失败", zap.Int("session_id", sessionID), zap.Error(err))
		return
	}
	if userMsg.ID == 0 || strings.TrimSpace(userMsg.Content) == "" {
		return
	}

	// 智能维修诊断的会话标题走本地截断：该功能的上游是外部 RAG 助手，一次命名调用就是
	// 一次白烧别人的配额（且 v2 的 answer 动辄几千字，拿来当标题纯属浪费）。
	title := ""
	if sel.FeatureKey == FeatureFaultDiagnosis {
		title = sanitizeTitle(userMsg.Content)
	} else {
		var err error
		title, err = s.generateTitleWithModel(ctx, sel, userMsg.Content)
		if err != nil {
			s.logger.Warn("自动命名：调用模型失败", zap.Int("session_id", sessionID), zap.Error(err))
			return
		}
	}
	title = sanitizeTitle(title)
	if title == "" || title == autoTitlePlaceholder {
		return
	}

	// 双重保险：再次校验标题仍为占位符（防止并发用户已手动改名）
	res := s.db.WithContext(ctx).Model(&model.AIChatSession{}).
		Where("id = ? AND user_id = ? AND title = ?", sessionID, userID, autoTitlePlaceholder).
		Update("title", title)
	if res.Error != nil {
		s.logger.Warn("自动命名：更新失败", zap.Int("session_id", sessionID), zap.Error(res.Error))
		return
	}
	if res.RowsAffected == 0 {
		// 会话不存在 / 不属于该用户 / 标题已不再是占位符（用户已手动改名）
		return
	}
	s.logger.Info("自动命名完成", zap.Int("session_id", sessionID), zap.String("title", title))
}

// generateTitleWithModel 调用对话同一选择子对应的模型，根据用户首条消息生成简短标题
// （凭证解析/client 构建/超时/收集循环全部在单一模型端口内单点）。
// 计量意图显式声明免费（ADR-0031 决策 2）：自动命名无独立功能键、随对话选择子发起，
// 若随注册表默认（其所属对话 billed=true）会与主对话双扣——CONTEXT.md「AI 计费」
// 免费清单收录本消费，显式声明使其从隐式漏网转为登记。
func (s *Service) generateTitleWithModel(ctx context.Context, sel ModelSelector, userMessage string) (string, error) {
	const titlePrompt = `请根据用户的问题，生成一个简短的中文会话标题。
要求：
1. 不超过 20 个字
2. 直接输出标题文字，不要加任何前缀（如"标题："、"会话："等）
3. 不要使用引号、书名号、冒号等符号
4. 不要以句号、问号等标点符号结尾
5. 概括用户问题的核心主题

用户问题：%s`

	msgs := []*schema.Message{
		schema.SystemMessage("你是一个会话标题生成助手，根据用户消息生成简短的中文标题。"),
		schema.UserMessage(fmt.Sprintf(titlePrompt, userMessage)),
	}
	title, _, err := s.port.Stream(withAIMeterFree(ctx), sel, msgs, nil)
	return title, err
}

// titleTrimRunes 需要从标题首尾去除的字符集合（使用 map 保证唯一性，避免 SA1024）。
var titleTrimRunes = map[rune]bool{
	'"':  true,            // ASCII 双引号
	'\'': true,            // ASCII 单引号
	'“':  true,            // 中文左双引号
	'”':  true,            // 中文右双引号
	'‘':  true,            // 中文左单引号
	'’':  true,            // 中文右单引号
	'「':  true, '」': true, // 日式直角引号
	'『': true, '』': true, // 日式双直角引号
	'【': true, '】': true, // 中文方头括号
	'《': true, '》': true, // 中文书名号
	'<': true, '>': true, // ASCII 尖括号
	':': true, '：': true, // 冒号（ASCII + 中文）
	'，': true, '。': true, // 中文逗号 + 中文句号
	'.': true,            // ASCII 句点
	'？': true, '?': true, // 问号（中文 + ASCII）
	'!': true, '！': true, // 感叹号（ASCII + 中文）
	';': true, '；': true, // 分号（ASCII + 中文）
}

// sanitizeTitle 清理模型生成的标题：去除空白、引号、首尾标点；截断到 30 字符。
func sanitizeTitle(raw string) string {
	t := strings.TrimSpace(raw)
	t = strings.TrimFunc(t, func(r rune) bool {
		return titleTrimRunes[r]
	})
	t = strings.TrimSpace(t)
	if t == "" {
		return ""
	}
	if r := []rune(t); len(r) > 30 {
		t = string(r[:30])
	}
	return t
}

// DeleteSession 删除会话及其消息（校验归属，ON DELETE CASCADE 自动删消息）。
func (s *Service) DeleteSession(ctx context.Context, userID, sessionID int) error {
	if err := s.ensureSessionOwned(ctx, userID, sessionID); err != nil {
		return err
	}
	return s.db.WithContext(ctx).Delete(&model.AIChatSession{}, sessionID).Error
}

// ListSessions 返回登录用户指定功能的会话列表（按创建时间倒序）。
// featureKey 为空时归入通用 AI 助手。
func (s *Service) ListSessions(ctx context.Context, userID int, featureKey string, agentKeys ...string) ([]AIChatSessionDTO, error) {
	if featureKey == "" {
		featureKey = FeatureAIAssistant
	}
	var rows []model.AIChatSession
	agentKey := ""
	query := s.db.WithContext(ctx).Where("user_id = ?", userID)
	if len(agentKeys) > 0 && agentKeys[0] != "" {
		agentKey = agentKeys[0]
		query = query.Where("agent_key = ?", agentKey).Order("updated_at DESC")
	} else {
		query = query.Where("agent_key IS NULL AND feature_key = ?", featureKey).Order("created_at DESC")
	}
	if err := query.Order("id DESC").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]AIChatSessionDTO, len(rows))
	for i, r := range rows {
		out[i] = AIChatSessionDTO{
			ID: r.ID, Title: r.Title, ModelName: r.ModelName, FeatureKey: r.FeatureKey, AgentKey: agentKey,
			CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		}
	}
	return out, nil
}

// EnsureSessionOwned 供 HTTP 层前置校验用：会话存在且属于该用户，否则 gorm.ErrRecordNotFound。
//
// 流式对话必须**在写 SSE 响应头之前**调它：一旦开始推流，失败就只剩 SSE 的 error 事件
// 这一条路，而那时的错误语义会和「上游模型失败」混在一起，客户端无法区分。
// 未登录（userID <= 0）或没指定会话（sessionID <= 0）时不落库，也就不需要校验，直接放行。
func (s *Service) EnsureSessionOwned(ctx context.Context, userID, sessionID int) error {
	if userID <= 0 || sessionID <= 0 {
		return nil
	}
	return s.ensureSessionOwned(ctx, userID, sessionID)
}

// ensureSessionOwned 判定会话存在且属于该用户，否则返回 gorm.ErrRecordNotFound。
//
// 会话归属判定**唯一实现**（票 2313）：读消息、改名、删除、自动命名、流式对话的持久化
// 五处共用这一句。此前写入侧各写一遍「登录了 + 给了 id」，漏掉了 user_id 那半个条件，
// 导致登录用户 A 传 B 的 session_id 就能把消息写进对方会话并刷新 updated_at。
//
// userID <= 0（未登录）或 sessionID <= 0（没指定会话）视为「不需要归属判定」，
// 调用方据此走不落库/不校验的既有路径。
func (s *Service) ensureSessionOwned(ctx context.Context, userID, sessionID int) error {
	var session model.AIChatSession
	if err := s.db.WithContext(ctx).Where("id = ? AND user_id = ?", sessionID, userID).
		Limit(1).Find(&session).Error; err != nil {
		return err
	}
	if session.ID == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// GetSessionMessages 返回指定会话的消息列表（按时间升序，校验归属）。
func (s *Service) GetSessionMessages(ctx context.Context, userID, sessionID int) ([]AIChatMessageDTO, error) {
	if err := s.ensureSessionOwned(ctx, userID, sessionID); err != nil {
		return nil, err
	}
	var rows []model.AIChatMessage
	if err := s.db.WithContext(ctx).Where("session_id = ?", sessionID).
		Order("created_at ASC, id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]AIChatMessageDTO, len(rows))
	for i, r := range rows {
		var imgs []string
		if r.Images != "" {
			// 解析失败按无图处理，不阻断消息列表
			_ = json.Unmarshal([]byte(r.Images), &imgs)
		}
		var sources []DiagnosisSource
		if r.Sources != "" {
			// 解析失败按无来源处理，不阻断消息列表
			_ = json.Unmarshal([]byte(r.Sources), &sources)
		}
		var meta *AIChatMessageMeta
		if r.Meta != "" {
			// 解析失败按无元数据处理：徽章与耗时是附注，读不出来不该让整条历史回放失败
			var m AIChatMessageMeta
			if err := json.Unmarshal([]byte(r.Meta), &m); err == nil {
				// 集合恒非 null（判据 5）：上游没命中徽章时落库的是 `[]`，
				// 但真遇到坏数据（null）也要在回放时归一，不能把 null 递给前端。
				if m.Badges == nil {
					m.Badges = []DiagnosisBadge{}
				}
				meta = &m
			}
		}
		out[i] = AIChatMessageDTO{
			ID: r.ID, Role: r.Role, Content: r.Content, Images: imgs, Sources: sources,
			FeatureKey: r.FeatureKey, ValuationOperation: r.ValuationOperation,
			Meta: meta, CreatedAt: r.CreatedAt,
		}
	}
	return out, nil
}

// persistError 面向用户的落库失败错误：Error() 只回人话，数据库原文留在 cause 里给日志。
//
// 为什么需要它：持久化失败的错误会经 handler 的 SSE error 事件直接透给浏览器
// （`sendEvent("error", map[string]string{"message": err.Error()})`）。用 fmt.Errorf 包装
// 会把驱动原文一并带出去 —— 实测能看到
// `保存用户消息失败: ERROR: insert or update on table "ai_chat_messages" violates
// foreign key constraint "ai_chat_messages_session_id_fkey" (SQLSTATE 23503)`
// 完整出现在浏览器上（票 2313）。这条路径连 HTTP 状态码都没有，只有 SSE 帧，
// 所以不能靠 response.ClientErrorText 那条「4xx 回原文 / 5xx 不回」的判据兜底。
type persistError struct {
	msg   string
	cause error
}

func (e *persistError) Error() string { return e.msg }

func (e *persistError) Unwrap() error { return e.cause }

// 持久化失败的对外文案（固定，不含驱动细节）。
const (
	persistUserMsgFailed      = "消息保存失败，请稍后重试"
	persistAssistantMsgFailed = "回复保存失败，请稍后重试"
	persistSessionTouchFailed = "会话时间更新失败，请稍后重试"
)

// StreamChat 流式对话。
// onChunk 回调用于推送增量内容；返回完整回复内容与计量产出（*Usage，闸门在端口装饰器
// 内单点，ADR-0031——预检/扣费/prompt 事实/请求标识降级均不在本服务，调用方透传请求标识
// 即可）。此处只把请求的模型选择字段投影为 ModelSelector（纯数据、零解析知识）并组装消息；
// 凭证解析（专项单绑定 → 双模式 → 旧来源）与传输（client 签名缓存/超时/Recv 收集）
// 全部在单一模型端口 Stream 内经注入 resolver 单点完成（ADR-0029 T2）。
func (s *Service) StreamChat(ctx context.Context, userID int, req StreamChatReq, sink StreamSinkWithResult) (string, *Usage, error) {
	sel := ModelSelector{
		AgentKey:      req.AgentKey,
		FeatureKey:    req.FeatureKey,
		Mode:          req.Mode,
		ModelSource:   req.ModelSource,
		ConfigID:      req.ConfigID,
		UserModelID:   req.UserModelID,
		UserID:        userID,
		CustomAPIKey:  req.CustomAPIKey,
		CustomBaseURL: req.CustomBaseURL,
		CustomModel:   req.CustomModel,
	}

	lastUserIdx := -1
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role == "user" {
			lastUserIdx = i
			break
		}
	}
	msgs, err := s.buildChatMessages(ctx, req.FeatureKey, req.Messages, lastUserIdx)
	if err != nil {
		return "", nil, err
	}

	// 计费事实随计费意图交给闸门：**传消息列表而不是算好的字符数**——口径（取哪一条用户
	// 消息、怎么取文本）只允许有一份实现（prompt_chars.go）。多模态消息经
	// buildImageUserMessage 重组，图片全部加载失败时注入的注记文本只存在于传输层消息——
	// DTO 才是口径事实源，注记不参与计费（ADR-0031 / ADR-0053 §5）。
	// 诊断参数（品牌/车型）在 v2 下没有消费方：v2 的请求体只有 content 一个文本通道，
	// 结构化过滤已退役，组句责任在 Web 前端（票 2241 的 diagnosisCompose）。
	// 保留 DTO 字段是为了不动已发布的前端契约，但不再经 ctx 传给 adapter。

	fullContent, usage, err := s.port.Stream(withAIPromptMessages(ctx, aiPromptMessagesFromDTO(req.Messages)), sel, msgs, sink)
	if err != nil {
		return fullContent, usage, err
	}

	// 持久化（仅登录用户且指定了 SessionID）
	if userID > 0 && req.SessionID > 0 {
		persisted, err := s.persistChatTurn(ctx, userID, req.SessionID, req.Messages, lastUserIdx, fullContent, sink, req.FeatureKey)
		if err != nil {
			return fullContent, usage, err
		}
		if persisted {
			s.scheduleSessionTitle(userID, req.SessionID, sel)
		}
	}

	return fullContent, usage, nil
}

func (s *Service) buildChatMessages(ctx context.Context, featureKey string, messages []StreamMessage, lastUserIdx int) ([]*schema.Message, error) {
	msgs := []*schema.Message{schema.SystemMessage(featureSystemPrompt(featureKey))}
	// 仅最后一条用户消息附带图片（多模态）；历史图片不重发（控制 token，规避多图限制）
	for i, m := range messages {
		switch m.Role {
		case "user":
			if i == lastUserIdx && len(m.Images) > 0 {
				userMsg, err := s.buildImageUserMessage(ctx, m.Content, m.Images)
				if err != nil {
					return nil, err
				}
				msgs = append(msgs, userMsg)
				continue
			}
			msgs = append(msgs, schema.UserMessage(m.Content))
		case "assistant":
			msgs = append(msgs, &schema.Message{Role: schema.Assistant, Content: m.Content})
		}
	}
	return msgs, nil
}

// 各步独立提交；失败时保留已成功写入，且不再调度异步标题。
func (s *Service) persistChatTurn(ctx context.Context, userID, sessionID int, messages []StreamMessage, lastUserIdx int, fullContent string, sink StreamSinkWithResult, featureKey string) (bool, error) {
	if lastUserIdx < 0 || lastUserIdx >= len(messages) {
		return false, nil
	}
	lastUser := messages[lastUserIdx]
	if lastUser.Content == "" && len(lastUser.Images) == 0 {
		return false, nil
	}

	// 纯图片消息（无文本）也允许持久化
	imagesJSON := ""
	if len(lastUser.Images) > 0 {
		if b, err := json.Marshal(lastUser.Images); err == nil {
			imagesJSON = string(b)
		}
	}
	now := time.Now()
	if featureKey == "" {
		featureKey = FeatureAIAssistant
	}
	if err := s.db.WithContext(ctx).Create(&model.AIChatMessage{
		SessionID: sessionID, Role: "user", Content: lastUser.Content, Images: imagesJSON, FeatureKey: featureKey,
	}).Error; err != nil {
		s.logger.Error("保存用户消息失败", zap.Int("session_id", sessionID), zap.Int("user_id", userID), zap.Error(err))
		return false, &persistError{msg: persistUserMsgFailed, cause: err}
	}
	// T5：诊断来源随助手消息持久化（sink.Result() → JSON 列；非诊断/空来源存空串）
	sourcesJSON := ""
	var result StreamResult
	if sink != nil {
		result = sink.Result()
	}
	if len(result.Sources) > 0 {
		if b, err := json.Marshal(result.Sources); err == nil {
			sourcesJSON = string(b)
		} else {
			s.logger.Warn("诊断来源序列化失败，按无来源落库", zap.Int("session_id", sessionID), zap.Error(err))
		}
	}
	// 能力徽章与耗时随助手消息持久化（票 2245 决策：trace 不落库）。
	// 只在该功能真产出元数据时写：通用对话的 done 载荷本来是 null，
	// 落一个 `{"badges":[],"elapsed":0}` 会让「有元数据」这个判据失去区分力。
	metaJSON := ""
	if result.HasMeta {
		meta := result.Meta
		if meta.Badges == nil {
			meta.Badges = []DiagnosisBadge{}
		}
		if b, err := json.Marshal(meta); err == nil {
			metaJSON = string(b)
		} else {
			s.logger.Warn("诊断元数据序列化失败，按无元数据落库", zap.Int("session_id", sessionID), zap.Error(err))
		}
	}
	if err := s.db.WithContext(ctx).Create(&model.AIChatMessage{
		SessionID: sessionID, Role: "assistant", Content: fullContent,
		Sources: sourcesJSON, Meta: metaJSON, FeatureKey: featureKey,
	}).Error; err != nil {
		s.logger.Error("保存助手消息失败", zap.Int("session_id", sessionID), zap.Int("user_id", userID), zap.Error(err))
		return false, &persistError{msg: persistAssistantMsgFailed, cause: err}
	}
	if err := s.db.WithContext(ctx).Model(&model.AIChatSession{}).
		Where("id = ?", sessionID).
		Updates(map[string]any{"updated_at": now}).Error; err != nil {
		s.logger.Error("更新会话时间失败", zap.Int("session_id", sessionID), zap.Int("user_id", userID), zap.Error(err))
		return false, &persistError{msg: persistSessionTouchFailed, cause: err}
	}
	return true, nil
}

func (s *Service) scheduleSessionTitle(userID, sessionID int, sel ModelSelector) {
	// 异步生成会话标题：仅当标题为占位符"新会话"时（首次对话）
	// 使用独立 context 避免请求结束后被取消；recover 防止 panic 影响主流程。
	// 凭证随选择子在端口内经 resolver 解析（与主对话同一路径）。
	go func() {
		defer func() {
			if r := recover(); r != nil {
				s.logger.Warn("自动命名 panic", zap.Int("session_id", sessionID), zap.Any("panic", r))
			}
		}()
		s.maybeGenerateSessionTitle(context.Background(), userID, sessionID, sel)
	}()
}

// buildImageUserMessage 构建带图片的多模态用户消息。
// 仅接受本站 images/ai-assistant/ 前缀的 URL（防 SSRF）；单张读取失败时跳过并在文本中注明，不中断对话。
func (s *Service) buildImageUserMessage(ctx context.Context, content string, images []string) (*schema.Message, error) {
	parts := make([]schema.MessageInputPart, 0, len(images)+2)
	if content != "" {
		parts = append(parts, schema.MessageInputPart{Type: schema.ChatMessagePartTypeText, Text: content})
	}
	var loadFails []string
	for _, u := range images {
		if !filestore.IsSiteAttachmentURL(u, filestore.AIAssistantImageDirPrefix) {
			loadFails = append(loadFails, u)
			continue
		}
		data, mime, err := s.fileSvc.Read(u)
		if err != nil || len(data) == 0 {
			s.logger.Warn("读取图片失败，跳过", zap.String("url", u), zap.Error(err))
			loadFails = append(loadFails, u)
			continue
		}
		b64 := base64.StdEncoding.EncodeToString(data)
		parts = append(parts, schema.MessageInputPart{
			Type: schema.ChatMessagePartTypeImageURL,
			Image: &schema.MessageInputImage{
				MessagePartCommon: schema.MessagePartCommon{
					Base64Data: &b64,
					MIMEType:   mime,
				},
			},
		})
	}
	if len(loadFails) > 0 {
		parts = append(parts, schema.MessageInputPart{
			Type: schema.ChatMessagePartTypeText,
			Text: "[部分图片加载失败: " + strings.Join(loadFails, ", ") + "]",
		})
	}
	if len(parts) == 0 {
		return nil, errors.New("消息内容为空")
	}
	return &schema.Message{Role: schema.User, UserInputMultiContent: parts}, nil
}

// UploadImage 上传 AI 助手对话图片：校验格式/大小后保存到 images/ai-assistant/ 子目录，返回可访问 URL。
func (s *Service) UploadImage(ctx context.Context, fileHeader *multipart.FileHeader) (string, error) {
	if fileHeader.Filename == "" {
		return "", errors.New("未选择文件")
	}
	if ok, msg := s.fileSvc.ValidateImage(fileHeader.Filename, fileHeader.Size); !ok {
		return "", errors.New(msg)
	}
	content, err := filestore.ReadMultipartFile(fileHeader)
	if err != nil {
		return "", errors.New("图片上传失败")
	}
	url, err := s.fileSvc.Save(content, fileHeader.Filename, filestore.AIAssistantImageDirPrefix)
	if err != nil {
		return "", errors.New("图片上传失败: " + err.Error())
	}
	return url, nil
}
