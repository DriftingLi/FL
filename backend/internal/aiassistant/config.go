// 实现业务服务层。
package aiassistant

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	"go.uber.org/zap"

	einomodel "github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	"gorm.io/gorm"

	"forklift-training/internal/model"
	"forklift-training/internal/security"
)

// AI 功能键常量、AllAIFeatures / FeatureLabel / featureChatKeys / featureSystemPrompt
// 均为注册表派生面，单点在 feature_registry.go（ADR-0030 决策 1）。

// ErrAIConfigNotFound AI 配置不存在（ADR-0062 票9）。旧写法在 RowsAffected==0 时返回裸
// gorm.ErrRecordNotFound，经「更新失败: 」前缀把驱动原文（record not found）送进中文界面。
var ErrAIConfigNotFound = errors.New("AI 配置不存在")

var ErrFeatureModelUnbound = errors.New("未绑定配置")

type ReasoningEffort string

const (
	ReasoningDefault ReasoningEffort = "default"
	ReasoningNone    ReasoningEffort = "none"
	ReasoningLow     ReasoningEffort = "low"
	ReasoningMedium  ReasoningEffort = "medium"
	ReasoningHigh    ReasoningEffort = "high"
	ReasoningMax     ReasoningEffort = "max"
)

// orDefault 把「没给」归一成 default。空串是「请求没带这个键」的形状，而数据库那列
// NOT NULL + CHECK 只接受六个取值之一——直接写空串会撞 CHECK，且错误信息指向约束名而不是
// 字段名。集中在这里归一，建/改两条路径共用一个事实。
func (e ReasoningEffort) orDefault() ReasoningEffort {
	if e == "" {
		return ReasoningDefault
	}
	return e
}

// OptionalFloat 可清空的数值入参：三态 = 键缺失 / 有值 / 显式 null。
//
// 为什么不能靠指针：JSON 的 null 解码到指针字段时把**外层**也置成 nil，所以 `*float64` 与
// `**float64` 都分不出「没传」和「传了 null」——后者正是「清空回服务商默认」这个必须支持的
// 语义（把温度清成 NULL 与设成 0 在上游是两种行为：0 是确定性采样）。只有自定义解码能记录
// 「这个键到底出现过没有」。
type OptionalFloat struct {
	Set   bool     // 请求里出现过这个键
	Value *float64 // nil 表示显式传了 null（清空）
}

// UnmarshalJSON 记录键出现过，并按 null / 数值两路解码。
func (o *OptionalFloat) UnmarshalJSON(data []byte) error {
	o.Set = true
	if string(bytes.TrimSpace(data)) == "null" {
		o.Value = nil
		return nil
	}
	var v float64
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	o.Value = &v
	return nil
}

// AIConfigDTO 返回给前端的配置对象（API Key 脱敏）。
type AIConfigDTO struct {
	ID              int             `json:"id"`
	Name            string          `json:"name"`
	APIKey          string          `json:"api_key"` // 脱敏后的 API Key（如 sk-da...9b3）
	BaseURL         string          `json:"base_url"`
	Model           string          `json:"model"`
	ReasoningEffort ReasoningEffort `json:"reasoning_effort"`
	// temperature 是标量指针而非集合，故不带 nullability 标签（那把锁只扫集合字段）；
	// 键恒在、未配置时为 null，由 extensions 表态。
	Temperature *float64  `json:"temperature" extensions:"x-nullable"`
	Description string    `json:"description"`
	IsActive    bool      `json:"is_active"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

// FeatureBindingDTO 功能绑定展示对象（全部功能均为单绑定：ConfigID/ConfigName 字段有效）。
type FeatureBindingDTO struct {
	FeatureKey   string `json:"feature_key"`
	FeatureLabel string `json:"feature_label"`
	ConfigID     *int   `json:"config_id,omitempty" extensions:"x-optional"`
	ConfigName   string `json:"config_name,omitempty" extensions:"x-optional"`
}

// ModelOption 供 AI 助手用户选择的模型选项（不含 api_key）。
type ModelOption struct {
	ID      int    `json:"id"`
	Name    string `json:"name"`
	Model   string `json:"model"`
	BaseURL string `json:"base_url"`
}

const (
	// aiResolveTTL 进程内热点解析缓存的 TTL：管理端改绑后最迟此延迟生效
	//（写路径同时主动失效，TTL 仅兜底多实例部署）。
	aiResolveTTL = 30 * time.Second
)

// aiResolveEntry 进程内热点解析缓存条目。
type aiResolveEntry struct {
	value   any
	expires time.Time
}

// aiResolveCache 进程内热点解析缓存（ResolveConfig/ListConfigsForFeature/ResolveAssistantPair）。
// 解密后的 API Key 只留在进程内、不落库；写路径（建/改/删配置与绑定）主动清空。
type aiResolveCache struct {
	mu      sync.Mutex
	entries map[string]aiResolveEntry
}

func (c *aiResolveCache) get(key string) (any, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok || time.Now().After(e.expires) {
		return nil, false
	}
	return e.value, true
}

func (c *aiResolveCache) set(key string, v any) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[string]aiResolveEntry)
	}
	c.entries[key] = aiResolveEntry{value: v, expires: time.Now().Add(aiResolveTTL)}
}

// invalidate 清空全部热点解析缓存（写路径调用）。
func (c *aiResolveCache) invalidate() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = nil
}

// ConfigService 多 AI 配置管理 + 功能绑定。
type ConfigService struct {
	db           *gorm.DB
	secretKey    string // 用于加密 API Key 的主密钥（SECRET_KEY）
	logger       *zap.Logger
	resolveCache *aiResolveCache
}

// NewConfigService 构造 ConfigService。
func NewConfigService(db *gorm.DB, secretKey string, logger *zap.Logger) *ConfigService {
	return &ConfigService{db: db, secretKey: secretKey, logger: logger, resolveCache: &aiResolveCache{}}
}

// ListConfigs 返回所有 AI 配置（API Key 脱敏）。
func (s *ConfigService) ListConfigs(ctx context.Context) ([]AIConfigDTO, error) {
	var rows []model.AIConfig
	if err := s.db.WithContext(ctx).Order("id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]AIConfigDTO, len(rows))
	for i, r := range rows {
		out[i] = AIConfigDTO{
			ID: r.ID, Name: r.Name, APIKey: s.maskKeyForDisplay(&r),
			BaseURL: r.BaseURL, Model: r.Model, ReasoningEffort: ReasoningEffort(r.ReasoningEffort),
			Temperature: r.Temperature,
			Description: r.Description, IsActive: r.IsActive,
			CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		}
	}
	return out, nil
}

// GetConfigByID 按 ID 查询配置（含完整 api_key，仅供后端内部使用）。
func (s *ConfigService) GetConfigByID(ctx context.Context, id int) (*model.AIConfig, error) {
	var cfg model.AIConfig
	if err := s.db.WithContext(ctx).First(&cfg, id).Error; err != nil {
		return nil, err
	}
	key, err := s.decryptAPIKey(&cfg)
	if err != nil {
		return nil, err
	}
	cfg.APIKey = key
	return &cfg, nil
}

// decryptAPIKey 解密配置的 API Key（解密切点单点，内部消费路径统一走此）。
func (s *ConfigService) decryptAPIKey(cfg *model.AIConfig) (string, error) {
	key, err := security.DecryptSecret(cfg.APIKey, s.secretKey)
	if err != nil {
		return "", fmt.Errorf("解密配置 %d 的 API Key 失败: %w", cfg.ID, err)
	}
	return key, nil
}

// maskKeyForDisplay 脱敏展示用解密：解密失败记日志并按原样脱敏（历史脏数据容忍，
// 仅列表展示路径使用；内部消费路径用 decryptAPIKey 直接报错）。
func (s *ConfigService) maskKeyForDisplay(cfg *model.AIConfig) string {
	key, err := security.DecryptSecret(cfg.APIKey, s.secretKey)
	if err != nil {
		s.logger.Warn("解密 API Key 失败，按原样脱敏展示", zap.Int("id", cfg.ID), zap.Error(err))
		key = cfg.APIKey
	}
	return MaskKey(key)
}

// CreateConfig 新建配置。modelName 对应数据库 model 字段。
// 允许创建同 model 的多个配置（用户可能用不同 api_key/base_url 重复配置同款模型）。
func (s *ConfigService) CreateConfig(ctx context.Context, name, apiKey, baseURL, modelName, description string, effort ReasoningEffort, temperature *float64) error {
	encKey, err := security.EncryptSecret(apiKey, s.secretKey)
	if err != nil {
		return fmt.Errorf("加密 API Key 失败: %w", err)
	}
	row := model.AIConfig{
		Name: name, APIKey: encKey, BaseURL: baseURL, Model: modelName,
		// 归一在写库前：列上是 NOT NULL + CHECK，空串会撞约束而不是落到默认值。
		Description: description, IsActive: true, ReasoningEffort: string(effort.orDefault()),
		Temperature: temperature,
	}
	if err := s.db.WithContext(ctx).Create(&row).Error; err != nil {
		return err
	}
	s.resolveCache.invalidate()
	return nil
}

// UpdateConfig 更新配置。apiKey 为空表示不修改。modelName 对应数据库 model 字段。
// 允许配置更新成与其它配置相同的 model（用户可能用不同 api_key/base_url 重复配置同款模型）。
//
// temperature 用 OptionalFloat 表达三态：未出现=不改、有值=设、显式 null=清空。一级指针做不到
// 「未出现」与「null」的区分（null 会把指针本身置 nil），而那正是「改回服务商默认」的路。
func (s *ConfigService) UpdateConfig(ctx context.Context, id int, name, apiKey, baseURL, modelName, description string, isActive *bool, effort *ReasoningEffort, temperature OptionalFloat) error {
	updates := map[string]any{
		"name":        name,
		"base_url":    baseURL,
		"model":       modelName,
		"description": description,
		"updated_at":  time.Now(),
	}
	if apiKey != "" {
		encKey, err := security.EncryptSecret(apiKey, s.secretKey)
		if err != nil {
			return fmt.Errorf("加密 API Key 失败: %w", err)
		}
		updates["api_key"] = encKey
	}
	if isActive != nil {
		updates["is_active"] = *isActive
	}
	if effort != nil {
		updates["reasoning_effort"] = *effort
	}
	if temperature.Set {
		// Value 为 nil 时进 map 后 GORM 写的是 NULL（即「清空」）。
		updates["temperature"] = temperature.Value
	}
	res := s.db.WithContext(ctx).Model(&model.AIConfig{}).Where("id = ?", id).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrAIConfigNotFound
	}
	s.resolveCache.invalidate()
	return nil
}

// DeleteConfig 删除配置。若被功能绑定则拒绝（需先解除绑定）。
func (s *ConfigService) DeleteConfig(ctx context.Context, id int) error {
	var count int64
	if err := s.db.WithContext(ctx).Model(&model.AIFeatureBinding{}).
		Where("config_id = ?", id).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return errors.New("该配置已被功能绑定，请先解除绑定后再删除")
	}
	res := s.db.WithContext(ctx).Delete(&model.AIConfig{}, id)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrAIConfigNotFound
	}
	s.resolveCache.invalidate()
	return nil
}

// ListBindings 返回所有 AI 功能的绑定情况（未绑定功能也展示，config_id 为 null）。
// #2109 阶段 B：原来的 Redis 展示缓存已退役（管理端低频读，直查 DB 即可）。
func (s *ConfigService) ListBindings(ctx context.Context) ([]FeatureBindingDTO, error) {
	return s.loadBindingsFromDB(ctx)
}

func (s *ConfigService) loadBindingsFromDB(ctx context.Context) ([]FeatureBindingDTO, error) {
	// 一次性查出所有绑定 + 配置信息
	type joinRow struct {
		FeatureKey string  `gorm:"column:feature_key"`
		ConfigID   *int    `gorm:"column:config_id"`
		ConfigName *string `gorm:"column:config_name"`
	}
	var rows []joinRow
	err := s.db.WithContext(ctx).Table("ai_feature_bindings AS b").
		Select("b.feature_key, b.config_id, c.name AS config_name").
		Joins("LEFT JOIN ai_configs AS c ON c.id = b.config_id").
		Order("b.feature_key ASC, b.id ASC").
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	// 按 feature_key 分组（全部单绑定，仅保留第一条）
	single := make(map[string]*joinRow, len(rows))
	for i := range rows {
		fk := rows[i].FeatureKey
		if single[fk] == nil {
			single[fk] = &rows[i]
		}
	}

	out := make([]FeatureBindingDTO, 0, len(AllAIFeatures))
	for _, fk := range AllAIFeatures {
		dto := FeatureBindingDTO{
			FeatureKey:   fk,
			FeatureLabel: FeatureLabel[fk],
		}
		if r := single[fk]; r != nil {
			dto.ConfigID = r.ConfigID
			if r.ConfigName != nil {
				dto.ConfigName = *r.ConfigName
			}
		}
		out = append(out, dto)
	}
	return out, nil
}

// ListConfigsForFeature 查询指定功能绑定的配置（含解密后 api_key；进程内热点缓存）。
// 全部功能均为单绑定，至多返回 1 条；保留切片形状便于回退列表消费。
func (s *ConfigService) ListConfigsForFeature(ctx context.Context, featureKey string) ([]model.AIConfig, error) {
	if !isValidFeature(featureKey) {
		return nil, fmt.Errorf("无效的功能键: %s", featureKey)
	}
	cacheKey := "feature-cfg:" + featureKey
	if v, ok := s.resolveCache.get(cacheKey); ok {
		return v.([]model.AIConfig), nil
	}
	var cfgs []model.AIConfig
	err := s.db.WithContext(ctx).
		Joins("JOIN ai_feature_bindings AS b ON b.config_id = ai_configs.id").
		Where("b.feature_key = ? AND ai_configs.is_active = ?", featureKey, true).
		Order("b.id ASC").
		Find(&cfgs).Error
	if err != nil {
		return nil, err
	}
	for i := range cfgs {
		key, err := s.decryptAPIKey(&cfgs[i])
		if err != nil {
			return nil, err
		}
		cfgs[i].APIKey = key
	}
	s.resolveCache.set(cacheKey, cfgs)
	return cfgs, nil
}

// UnbindConfig 解除指定功能的配置绑定（等效于 SetBinding(featureKey, 0)）。
func (s *ConfigService) UnbindConfig(ctx context.Context, featureKey string, configID int) error {
	if !isValidFeature(featureKey) {
		return fmt.Errorf("无效的功能键: %s", featureKey)
	}
	if configID <= 0 {
		return errors.New("config_id 必须大于 0")
	}
	res := s.db.WithContext(ctx).
		Where("feature_key = ? AND config_id = ?", featureKey, configID).
		Delete(&model.AIFeatureBinding{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	s.invalidateBindings(ctx)
	return nil
}

// SetBinding 绑定功能到指定配置。
// configID=0 表示解除绑定（清空该功能的所有绑定），configID>0 表示 UPSERT（覆盖原绑定）。
func (s *ConfigService) SetBinding(ctx context.Context, featureKey string, configID int) error {
	if !isValidFeature(featureKey) {
		return fmt.Errorf("无效的功能键: %s", featureKey)
	}
	// 若指定了 configID，校验配置存在且 is_active=true
	if configID > 0 {
		var cfg model.AIConfig
		err := s.db.WithContext(ctx).Select("id, is_active").First(&cfg, configID).Error
		if err != nil {
			return fmt.Errorf("配置不存在: %w", err)
		}
		if !cfg.IsActive {
			return errors.New("该配置已停用，请先启用或选择其他配置")
		}
	}

	now := time.Now()
	if configID == 0 {
		// 解除绑定：清空该功能的所有绑定
		res := s.db.WithContext(ctx).Where("feature_key = ?", featureKey).
			Delete(&model.AIFeatureBinding{})
		if res.Error != nil {
			return res.Error
		}
	} else {
		// 单绑定：UPSERT
		row := model.AIFeatureBinding{FeatureKey: featureKey, ConfigID: configID, UpdatedAt: now}
		res := s.db.WithContext(ctx).Model(&model.AIFeatureBinding{}).
			Where("feature_key = ?", featureKey).
			Updates(map[string]any{"config_id": configID, "updated_at": now})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			if err := s.db.WithContext(ctx).Create(&row).Error; err != nil {
				return err
			}
		}
	}

	s.invalidateBindings(ctx)
	return nil
}

// invalidateBindings 绑定写路径的失效：只剩进程内热点解析缓存
// （#2109 阶段 B：Redis 展示缓存已退役）。
func (s *ConfigService) invalidateBindings(_ context.Context) {
	s.resolveCache.invalidate()
}

// ResolveConfig 根据 feature_key 解析绑定的配置（进程内热点缓存，对话热路径直查 DB 的替代）。
// 仅查找 ai_feature_bindings → ai_configs（is_active=true），未绑定时返回空配置（APIKey 为空，调用方据此报错）。
func (s *ConfigService) ResolveConfig(ctx context.Context, featureKey string) ChatSettings {
	cacheKey := "resolve:" + featureKey
	if v, ok := s.resolveCache.get(cacheKey); ok {
		return v.(ChatSettings)
	}
	resolved := s.loadResolveConfig(ctx, featureKey)
	s.resolveCache.set(cacheKey, resolved)
	return resolved
}

// loadResolveConfig ResolveConfig 的 DB 路径。
func (s *ConfigService) loadResolveConfig(ctx context.Context, featureKey string) ChatSettings {
	var b model.AIFeatureBinding
	err := s.db.WithContext(ctx).Where("feature_key = ?", featureKey).Limit(1).Find(&b).Error
	if err == nil && b.ConfigID > 0 {
		var cfg model.AIConfig
		if err := s.db.WithContext(ctx).First(&cfg, b.ConfigID).Error; err == nil && cfg.IsActive {
			key, err := s.decryptAPIKey(&cfg)
			if err != nil {
				s.logger.Warn("ResolveConfig 解密 API Key 失败，配置不可用", zap.Int("config_id", b.ConfigID), zap.Error(err))
				return ChatSettings{Source: "decrypt-failed"}
			}
			cfg.APIKey = key
			return boundChatSettings(&cfg)
		}
	}
	// 未绑定或绑定失效，返回空配置（APIKey 为空，调用方据此报错）
	return ChatSettings{Source: "unbound"}
}

// ResolveAssistantPair AI 助手双模式绑定解析（降级阶梯单点，#397）：
// ① normal/expert 各自单绑定 → ② 双双未绑定时回退遗留 ai_assistant 多绑定
// （第一条→normal，第二条→expert，仅一条时 expert 复用 normal）。
// 展示（ListAssistantModes）与对话凭证解析（ResolveChatSettings）共用，不再各写一份阶梯。
func (s *ConfigService) ResolveAssistantPair(ctx context.Context) (normal, expert *model.AIConfig, err error) {
	normalCfgs, err := s.ListConfigsForFeature(ctx, FeatureAIAssistantNormal)
	if err != nil {
		return nil, nil, err
	}
	expertCfgs, err := s.ListConfigsForFeature(ctx, FeatureAIAssistantExpert)
	if err != nil {
		return nil, nil, err
	}
	if len(normalCfgs) == 0 && len(expertCfgs) == 0 {
		// ② 回退遗留 ai_assistant 多绑定（兼容存量部署）
		legacyCfgs, err := s.ListConfigsForFeature(ctx, FeatureAIAssistant)
		if err != nil {
			return nil, nil, err
		}
		if len(legacyCfgs) > 0 {
			normal = &legacyCfgs[0]
		}
		if len(legacyCfgs) > 1 {
			expert = &legacyCfgs[1]
		} else if len(legacyCfgs) == 1 {
			// 单条时 expert 复用同一配置，避免前端无可用
			expert = normal
		}
		return normal, expert, nil
	}
	if len(normalCfgs) > 0 {
		normal = &normalCfgs[0]
	}
	if len(expertCfgs) > 0 {
		expert = &expertCfgs[0]
	}
	return normal, expert, nil
}

// ConfigResolver 由 *ConfigService 提供唯一实现（ADR-0029 决策 2：解析知识不泄出配置 service）。
var _ ConfigResolver = (*ConfigService)(nil)

// featureChatKeys 注册表派生面（专项对话功能键集合），声明在 feature_registry.go；
// 此处唯一消费：对话凭证解析的专项功能优先分支。

// ResolveFeatureSettings 阻塞栈凭证解析（ConfigResolver 实现；自 GenerationService.ensureClient
// 的解析段迁入）：featureKey → 管理端单绑定；空键/未绑定报错（不再降级到环境变量）。
func (s *ConfigService) ResolveFeatureSettings(ctx context.Context, featureKey string) (ChatSettings, error) {
	// 空键查不到绑定（ResolveConfig 返回 unbound），与未绑定共用同一报错分支
	cur := s.ResolveConfig(ctx, featureKey)
	if cur.APIKey == "" {
		return ChatSettings{}, fmt.Errorf("AI 功能 %q %w，请在管理员后台 AI 配置页面绑定", featureKey, ErrFeatureModelUnbound)
	}
	return cur, nil
}

// ResolveChatSettings 对话凭证解析（ConfigResolver 实现；自 Service.resolveModelConfig
// 迁入，三重 switch 的知识内聚在配置 service，#606）。
// 优先级：专项功能（FeatureKey，管理端单绑定）→ Mode 双模式（normal/expert）→ 兼容旧 ModelSource。
func (s *ConfigService) ResolveChatSettings(ctx context.Context, sel ModelSelector) (ChatSettings, error) {
	// 专项功能：由管理端单绑定解析，忽略选择子中的模型来源字段（防绕过）
	if featureChatKeys[sel.FeatureKey] {
		mc := s.ResolveConfig(ctx, sel.FeatureKey)
		if mc.APIKey == "" {
			return ChatSettings{}, errors.New("管理员未配置该功能的模型，请联系管理员")
		}
		return mc, nil
	}
	// 通用助手：Mode 双模式（隐藏底层模型）——降级阶梯在 ResolveAssistantPair 单点
	if sel.Mode == ModeNormal || sel.Mode == ModeExpert {
		normal, expert, err := s.ResolveAssistantPair(ctx)
		if err != nil {
			return ChatSettings{}, fmt.Errorf("校验可用模型失败: %w", err)
		}
		cfg := normal
		if sel.Mode == ModeExpert {
			cfg = expert
		}
		if cfg == nil {
			return ChatSettings{}, errors.New("该模式未绑定模型，请联系管理员配置")
		}
		return boundChatSettings(cfg), nil
	}
	switch sel.ModelSource {
	case "admin":
		// 校验该配置是否被管理员绑定到 AI 助手功能（兼容旧前端：同时校验新双绑定的两个 Feature）
		boundCfgsNormal, _ := s.ListConfigsForFeature(ctx, FeatureAIAssistantNormal)
		boundCfgsExpert, _ := s.ListConfigsForFeature(ctx, FeatureAIAssistantExpert)
		boundCfgsLegacy, _ := s.ListConfigsForFeature(ctx, FeatureAIAssistant)
		allBound := append(append(boundCfgsNormal, boundCfgsExpert...), boundCfgsLegacy...)
		var cfg *model.AIConfig
		for i := range allBound {
			if allBound[i].ID == sel.ConfigID {
				cfg = &allBound[i]
				break
			}
		}
		if cfg == nil {
			return ChatSettings{}, errors.New("该模型未绑定到 AI 助手，请联系管理员或选择自定义模型")
		}
		return boundChatSettings(cfg), nil
	case "user":
		if sel.UserID == 0 {
			return ChatSettings{}, errors.New("未登录不能使用用户自定义模型")
		}
		var m model.AIUserModel
		if err := s.db.WithContext(ctx).Where("id = ? AND user_id = ?", sel.UserModelID, sel.UserID).
			Limit(1).Find(&m).Error; err != nil {
			return ChatSettings{}, err
		}
		if m.ID == 0 {
			return ChatSettings{}, gorm.ErrRecordNotFound
		}
		key, err := security.DecryptSecret(m.APIKey, s.secretKey)
		if err != nil {
			return ChatSettings{}, fmt.Errorf("解密用户自定义模型 API Key 失败: %w", err)
		}
		return userChatSettings(&m, key), nil
	case "custom":
		if sel.CustomAPIKey == "" || sel.CustomBaseURL == "" || sel.CustomModel == "" {
			return ChatSettings{}, errors.New("自定义模型配置不完整")
		}
		return ChatSettings{APIKey: sel.CustomAPIKey, BaseURL: sel.CustomBaseURL, Model: sel.CustomModel, Source: "custom"}, nil
	}
	return ChatSettings{}, fmt.Errorf("未知的 model_source: %s", sel.ModelSource)
}

func boundChatSettings(cfg *model.AIConfig) ChatSettings {
	return ChatSettings{APIKey: cfg.APIKey, BaseURL: cfg.BaseURL, Model: cfg.Model,
		ReasoningEffort: ReasoningEffort(cfg.ReasoningEffort), Temperature: cfg.Temperature,
		Source: "binding:" + cfg.Name}
}

// userChatSettings 用户自定义模型的凭证快照。与 boundChatSettings 对称，两张表参数同口径；
// 分开成两个函数是因为类型不同，合并只会引入一个没人认的抽象。
func userChatSettings(m *model.AIUserModel, apiKey string) ChatSettings {
	return ChatSettings{APIKey: apiKey, BaseURL: m.BaseURL, Model: m.Model,
		ReasoningEffort: ReasoningEffort(m.ReasoningEffort), Temperature: m.Temperature,
		Source: "user:" + m.Name}
}

// 连通性测试的探针预算与超时（原先内联的 10 / 30s）。
//
// 预算从 10 提到 64：探针只要求回一句 "OK"，但**思考默认是开的**（厂商文档：省略 thinking 且
// 省略 reasoning_effort 时默认开启），10 个 token 会被思考直接吃光 ⇒ finish_reason=length、
// 正文为空、且不报错。于是「连接成功」在一条其实不可用的配置上成立。
// 探针预算再经 effectiveMaxTokens 叠加思考余量，与生产路径同一口径。
const (
	aiConfigProbeTokens  = 64
	aiConfigProbeTimeout = 60 * time.Second
)

// TestConfig 管理端配置连通性测试：解密配置后建 eino client 发最小补全请求
// （超时纪律单点在 service；一次性诊断调用，不经 adapter 签名缓存）。
//
// 判据是「真的回了内容」，不只是「没有 error」：只判 err 时，token 被截断的空回复会被算作
// 连通（假绿），而部分上游对过小的 max_tokens 报错又会把好配置判红（假红）。两条都由
// 「探针预算足够 + 空正文判失败」覆盖。
func (s *ConfigService) TestConfig(ctx context.Context, id int) error {
	row, err := s.GetConfigByID(ctx, id)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, aiConfigProbeTimeout)
	defer cancel()
	settings := boundChatSettings(row)
	chatModel, err := newEinoChatModel(ctx, settings)
	if err != nil {
		return fmt.Errorf("构建模型失败: %w", err)
	}
	resp, err := chatModel.Generate(ctx, []*schema.Message{
		schema.UserMessage("请回复 'OK'"),
	}, einomodel.WithMaxTokens(effectiveMaxTokens(aiConfigProbeTokens, settings.ReasoningEffort)))
	if err != nil {
		return err
	}
	if content, _ := responseContent(resp); content == "" {
		return errors.New("连通性测试未返回内容：可能被 token 上限截断，或该模型不响应此端点")
	}
	return nil
}

func (s *ConfigService) TestValuationOutput(ctx context.Context, id int) error {
	row, err := s.GetConfigByID(ctx, id)
	if err != nil {
		return err
	}
	settings := boundChatSettings(row)
	format, err := structuredOutputFormat(settings.BaseURL, strings.TrimSpace(os.Getenv("AI_VALUATION_OUTPUT_FORMAT")))
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, aiConfigProbeTimeout)
	defer cancel()
	spec := `{"type":"object","properties":{"tonnage":{"type":"number"}},"required":["tonnage"],"additionalProperties":false}`
	if format == jsonObjectFormat {
		spec = jsonObjectFormat
	}
	chatModel, err := newEinoChatModel(ctx, settings, spec)
	if err != nil {
		return errors.New("无法构建估值探测模型")
	}
	response, err := chatModel.Generate(ctx, []*schema.Message{
		schema.SystemMessage(`你是车辆资料提取助手。从输入提取额定吨位，只输出一个 JSON 对象，键是 tonnage，值必须是 JSON 数字（不要引号和单位）。例如「5 吨叉车」输出 {"tonnage":5}。`),
		schema.UserMessage("这是一台 3 吨叉车。"),
	}, einomodel.WithMaxTokens(effectiveMaxTokens(128, settings.ReasoningEffort)), einomodel.WithTemperature(0.1))
	if err != nil {
		return errors.New("模型未通过 " + format + " 输出探测")
	}
	content, finish := responseContent(response)
	var output map[string]float64
	if (finish != "" && finish != "stop") || json.Unmarshal([]byte(content), &output) != nil || len(output) != 1 || output["tonnage"] != 3 {
		return errors.New("模型未返回完整且符合预期的 JSON")
	}
	return nil
}

// HasActiveConfigs 是否存在已启用的 AI 配置。
// 服务启动时用于告警：若未配置任何模型，简答题评分等 AI 功能将走导师人工评分。
func (s *ConfigService) HasActiveConfigs(ctx context.Context) bool {
	var count int64
	if err := s.db.WithContext(ctx).Model(&model.AIConfig{}).
		Where("is_active = ?", true).Count(&count).Error; err != nil {
		s.logger.Warn("查询 AI 配置失败", zap.Error(err))
		return false
	}
	return count > 0
}

// MaskKey 脱敏 API Key，保留前 6 位与后 4 位。
func MaskKey(k string) string {
	if k == "" {
		return ""
	}
	if len(k) <= 10 {
		masked := make([]byte, len(k))
		for i := range masked {
			masked[i] = '*'
		}
		return string(masked)
	}
	return k[:6] + "..." + k[len(k)-4:]
}
