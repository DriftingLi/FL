package valuation

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/middleware"
)

func TestWorkspaceValuationPostgresTurnRecoveryAndOwnership(t *testing.T) {
	conversation, pool, _, model := newSuggestionPostgresService(t)
	ctx := context.Background()
	db, err := gorm.Open(postgres.Open(pool.Config().ConnConfig.ConnString()), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	assistant := aiassistant.NewService(db, nil, nil, "test-secret", zap.NewNop(), model)
	conversation.EnableChatTurns(assistant, NewPostgresTrialSnapshotReader(pool), "production", nil)
	model.structured = func(_ context.Context, feature string, messages []*schema.Message, outputSchema string, _ aiassistant.StructuredCompleteOptions) (string, error) {
		if feature != aiassistant.FeatureValuationDraftSuggest || !strings.Contains(outputSchema, `"intent"`) || len(messages) != 3 {
			return "", errors.New("估值结构化请求缺少轮次意图或用户上下文")
		}
		return `{"schema_version":1,"intent":"update","reply":"","patches":[
			{"field":"brand","state":"value","value":"杭叉"},
			{"field":"tonnage","state":"value","value":2.5},
			{"field":"vehicle_type","state":"value","value":"电动叉车"},
			{"field":"factory_year","state":"range","range":{"min":2019,"max":2021}}
		],"supplements":{},"questions":[]}`, nil
	}
	const userID = 7
	session, err := assistant.CreateSession(ctx, userID, "车辆咨询", "", aiassistant.WorkspaceSessionKey)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conversation.workspaceDraft(ctx, userID+1, session.ID, false); !errors.Is(err, ErrDraftNotFound) {
		t.Fatalf("跨账号读取草稿: %v", err)
	}
	draft, err := conversation.workspaceDraft(ctx, userID, session.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	chat := &valuationChatContext{userID: userID, sessionID: session.ID, text: "杭叉 2.5 吨电动车，约 2019 到 2021 年出厂", history: []string{"我想估一台叉车"}}
	request := &SuggestDraftRequest{OperationID: "chat-year-range", BaseVersion: draft.Version, Text: chat.text}
	const path = "/conversation/turns"
	router := gin.New()
	router.POST(path, func(c *gin.Context) {
		c.Set(string(middleware.CtxUserID), userID)
		(&ConversationHandler{svc: conversation}).ChatTurn(c)
	})
	payload, err := json.Marshal(ValuationChatTurnRequest{SuggestDraftRequest: *request, DraftID: draft.ID, SessionID: session.ID, History: chat.history})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		wire := httptest.NewRequest(http.MethodPost, path, strings.NewReader(string(payload)))
		wire.Header.Set("Content-Type", "application/json")
		wire.Header.Set("Accept", "text/event-stream")
		response := httptest.NewRecorder()
		router.ServeHTTP(response, wire)
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "event: card") ||
			!strings.Contains(response.Body.String(), "event: done") {
			t.Fatalf("估值 SSE 轮次失败: %d %s", response.Code, response.Body.String())
		}
	}
	operationKey := suggestionOperationKey(draft.ID, request.OperationID)
	result := awaitSuggestionPostgres(t, conversation, operationKey)
	if result.Status != OperationStatusSucceeded || result.Result == nil || result.Result.Trial == nil {
		t.Fatalf("估值试算轮次未完成: %+v", result)
	}
	trial := result.Result.Trial
	if trial.ReasonCode != TrialReasonGlobalDisabled || trial.Interval != nil ||
		trial.Input.FactoryMin == nil || *trial.Input.FactoryMin != 2019 ||
		trial.Input.FactoryMax == nil || *trial.Input.FactoryMax != 2021 {
		t.Fatalf("年份范围或关闭行为错误: %+v", trial)
	}
	if _, err := conversation.GetOperation(ctx, operationKey, userID+1); !errors.Is(err, ErrOperationNotFound) {
		t.Fatalf("跨账号读取估值卡片: %v", err)
	}
	messages, err := assistant.GetSessionMessages(ctx, userID, session.ID)
	if err != nil || len(messages) != 2 || messages[1].FeatureKey != aiassistant.FeatureValuationDraftSuggest || messages[1].ValuationOperation != result.ID {
		t.Fatalf("历史消息恢复或去重失败: %+v %v", messages, err)
	}
	newDraft, err := conversation.workspaceDraft(ctx, userID, session.ID, true)
	if err != nil || newDraft.ID == draft.ID || newDraft.Fields["brand"].State != DraftFieldMissing {
		t.Fatalf("新建估值未隔离草稿: %+v %v", newDraft, err)
	}
}
