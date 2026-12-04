package valuation

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"forklift-training/internal/middleware"
	"forklift-training/pkg/response"
)

type WorkspaceDraftRequest struct {
	SessionID int  `json:"session_id" binding:"required"`
	Reset     bool `json:"reset"`
}

type ValuationChatTurnRequest struct {
	SuggestDraftRequest
	DraftID   string   `json:"draft_id,omitempty" extensions:"x-optional"`
	SessionID int      `json:"session_id,omitempty" extensions:"x-optional"`
	History   []string `json:"history,omitempty" nullability:"nonnil" extensions:"x-optional"`
}

// WorkspaceDraft 获取当前会话的草稿，或显式开始一台新车。
// @Summary 打开聊天工作台车辆草稿
// @Tags 残值-对话
// @Accept json
// @Produce json
// @Param body body WorkspaceDraftRequest true "工作台会话与重置标记"
// @Success 200 {object} response.R{data=ValuationDraft}
// @Router /valuation/conversation/workspace-draft [post]
func (h *ConversationHandler) WorkspaceDraft(c *gin.Context) {
	var req WorkspaceDraftRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "会话信息无效")
		return
	}
	userID := middleware.CurrentUserID(c)
	draft, err := h.svc.workspaceDraft(c.Request.Context(), userID, req.SessionID, req.Reset)
	if err != nil {
		conversationErrStatus.RenderError(c, err)
		return
	}
	response.Success(c, draft)
}

// ChatTurn 在估值对话中受理一轮，流式客户端可从同一请求接收结果。
// @Summary 受理估值聊天轮次
// @Tags 残值-对话
// @Accept json
// @Produce json,text/event-stream
// @Param body body ValuationChatTurnRequest true "估值轮次"
// @Success 200 {object} response.R{data=ConversationOperation}
// @Success 202 {object} response.R{data=ConversationOperation}
// @Router /valuation/conversation/turns [post]
func (h *ConversationHandler) ChatTurn(c *gin.Context) {
	var req ValuationChatTurnRequest
	if err := c.ShouldBindJSON(&req); err != nil || h.svc.turns == nil || req.SessionID < 0 {
		response.BadRequest(c, "估值对话请求无效")
		return
	}
	ctx := c.Request.Context()
	userID := middleware.CurrentUserID(c)
	if req.SessionID > 0 {
		draft, err := h.svc.workspaceDraft(ctx, userID, req.SessionID, false)
		if err != nil {
			conversationErrStatus.RenderError(c, err)
			return
		}
		if req.DraftID != "" && draft.ID != req.DraftID {
			conversationErrStatus.RenderError(c, ErrDraftVersionConflict)
			return
		}
		req.DraftID = draft.ID
	}
	chat := &valuationChatContext{userID: userID, sessionID: req.SessionID, text: strings.TrimSpace(req.Text), history: req.History}
	op, err := h.svc.requestSuggestions(ctx, req.DraftID, &req.SuggestDraftRequest, userID, middleware.ClientIP(c), chat)
	if err != nil {
		conversationErrStatus.RenderError(c, err)
		return
	}
	save := func() error {
		if chat.sessionID > 0 && op.Status == OperationStatusSucceeded && op.Result != nil {
			return h.svc.turns.saveTurn(ctx, chat, op.ID, op.Result.Reply)
		}
		return nil
	}
	if !strings.Contains(c.GetHeader("Accept"), "text/event-stream") {
		if err := save(); err != nil {
			conversationErrStatus.RenderError(c, err)
			return
		}
		if op.Status != OperationStatusPending {
			response.Success(c, op)
			return
		}
		c.JSON(http.StatusAccepted, response.R{Code: http.StatusAccepted, Message: "已受理", Data: op})
		return
	}
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("X-Accel-Buffering", "no")
	send := func(event string, value any) {
		data, _ := json.Marshal(value)
		_, _ = c.Writer.WriteString("event: " + event + "\ndata: " + string(data) + "\n\n")
		c.Writer.Flush()
	}
	send("status", gin.H{"text": "正在核对车辆资料", "operation_id": op.ID})
	tick := time.NewTicker(500 * time.Millisecond)
	defer tick.Stop()
	for op.Status == OperationStatusPending {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			op, err = h.svc.GetOperation(ctx, op.ID, userID)
			if err != nil {
				send("error", gin.H{"message": "暂时无法读取估值结果，可以重试查看。"})
				return
			}
		}
	}
	if err := save(); err != nil {
		send("error", gin.H{"message": "估值已完成，请重试保存本轮结果。"})
		return
	}
	if op.Result != nil && op.Status == OperationStatusSucceeded {
		send("message", gin.H{"content": op.Result.Reply})
		send("card", op)
	}
	send("done", op)
}
