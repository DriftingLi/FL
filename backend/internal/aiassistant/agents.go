package aiassistant

import (
	"context"
	"errors"
	"slices"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"forklift-training/internal/middleware"
	"forklift-training/internal/model"
	"forklift-training/pkg/response"
)

type AgentDescriptor struct {
	RouteName    string   `json:"route_name"`
	Key          string   `json:"key"`
	Title        string   `json:"title"`
	Description  string   `json:"description"`
	RequiresAuth bool     `json:"requires_auth"`
	Features     []string `json:"features"`
}

var agents = []AgentDescriptor{
	{"ValuationConversation", "valuation", "残值评估助手", "核对车辆资料、查看参考区间、生成正式评估。", false, []string{FeatureValuationDraftSuggest}},
	{"AIGeneral", "general", "通用助手", "日常问答，支持维保知识、图纸识别和习题解答。", true, []string{FeatureAIAssistant, FeatureMaintenanceKnowledge, FeatureDrawingRecognition, FeatureExerciseSolving}},
	{"AIAssistantFeature", "diagnosis", "智能维修诊断", "按品牌、车型和故障现象整理排查方向。", true, []string{FeatureFaultDiagnosis}},
}

func agentByKey(key string) *AgentDescriptor {
	for i := range agents {
		if agents[i].Key == key {
			return &agents[i]
		}
	}
	return nil
}

func (h *handler) requireScopedSession(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效会话")
		c.Abort()
		return
	}
	_, err = h.svc.scopedSession(c.Request.Context(), middleware.CurrentUserID(c), id, c.Query("agent_key"))
	if errors.Is(err, gorm.ErrRecordNotFound) {
		response.NotFound(c, "会话不存在")
		c.Abort()
	} else if err != nil {
		response.ServerErrorCause(c, "会话信息读取失败", err)
		c.Abort()
	}
}

func (s *Service) scopedSession(ctx context.Context, userID, id int, agentKey string) (*model.AIChatSession, error) {
	var session model.AIChatSession
	query := s.db.WithContext(ctx).Where("id = ? AND user_id = ?", id, userID)
	if agentKey == "" {
		query = query.Where("agent_key IS NULL")
	} else {
		query = query.Where("agent_key = ?", agentKey)
	}
	if err := query.First(&session).Error; err != nil {
		return nil, err
	}
	return &session, nil
}

func (s *Service) validateAgentTurn(ctx context.Context, userID int, req StreamChatReq) error {
	if req.AgentKey == "" {
		if req.SessionID <= 0 {
			return nil
		}
		_, err := s.scopedSession(ctx, userID, req.SessionID, "")
		return err
	}
	agent := agentByKey(req.AgentKey)
	if agent == nil || req.AgentKey == "valuation" || req.SessionID <= 0 {
		return gorm.ErrRecordNotFound
	}
	key := req.FeatureKey
	if key == "" {
		key = FeatureAIAssistant
	}
	if !slices.Contains(agent.Features, key) {
		return gorm.ErrRecordNotFound
	}
	_, err := s.scopedSession(ctx, userID, req.SessionID, req.AgentKey)
	return err
}
