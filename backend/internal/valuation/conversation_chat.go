package valuation

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/cloudwego/eino/schema"

	"forklift-training/internal/aiassistant"
)

type WorkspaceChatSessions interface {
	ResolveWorkspaceDraft(context.Context, int, int, func(string) (string, error)) error
	SaveWorkspaceValuationTurn(context.Context, int, int, string, string, string) error
}

type valuationChat struct {
	sessions WorkspaceChatSessions
	reader   TrialSnapshotReader
	metrics  *TrialHandler
	appEnv   string
}

type valuationChatContext struct {
	userID    int
	sessionID int
	history   []string
	text      string
}

var valuationChatSchema = func() string {
	var root map[string]any
	if err := json.Unmarshal([]byte(valuationSuggestionSchemaJSON), &root); err != nil {
		panic(err)
	}
	properties := root["properties"].(map[string]any)
	properties["intent"] = map[string]any{"type": "string", "enum": []string{"answer", "update", "estimate", "review"}}
	properties["reply"] = map[string]any{"type": "string", "maxLength": 500}
	root["required"] = append(root["required"].([]any), "intent", "reply")
	encoded, err := json.Marshal(root)
	if err != nil {
		panic(err)
	}
	return string(encoded)
}()

var chatMoneyAmount = regexp.MustCompile(`[¥￥]|[0-9０-９零一二两三四五六七八九十百千万亿]+\s*(?:万元|块钱|元|人民币)|[0-9０-９]+(?:\.[0-9０-９]+)?\s*万(?:左右|起|上下|\b|$)`)

func valuationChatMessages(messages []*schema.Message, history []string) []*schema.Message {
	instructions := messages[0].Content + `
本轮是对话。JSON 顶层另外必须输出 intent 和 reply。
输出 intent 和 reply 的值必须是字符串；例如整理资料时，在上述 JSON 示例的顶层加入 "intent":"update","reply":""。
intent=answer 回答估值或车辆资料概念，保持草稿；update 表示提供或纠正资料；
estimate 表示要求试算；review 表示希望核对资料或生成正式报告。用户在试算中补充资料时使用 update。
reply 仅在 answer 时用于解释概念。不得给出报价、价格区间或宣称已提交评估。
历史用户陈述用于消解本轮指代，不自动覆盖已经核对的草稿。当前有多车或指代不清时先询问。`
	messages[0] = schema.SystemMessage(instructions)
	if len(history) == 0 {
		return messages
	}
	if len(history) > 6 {
		history = history[len(history)-6:]
	}
	lines := make([]string, 0, len(history))
	for _, line := range history {
		runes := []rune(strings.TrimSpace(line))
		if len(runes) > 500 {
			runes = runes[:500]
		}
		lines = append(lines, string(runes))
	}
	encoded, _ := json.Marshal(lines)
	return []*schema.Message{messages[0], schema.UserMessage("以往用户陈述：" + string(encoded)), messages[1]}
}

func (s *ConversationService) EnableChatTurns(sessions WorkspaceChatSessions, reader TrialSnapshotReader, appEnv string, metrics *TrialHandler) {
	s.turns = &valuationChat{sessions: sessions, reader: reader, appEnv: appEnv, metrics: metrics}
}

func (s *ConversationService) workspaceDraft(ctx context.Context, userID, sessionID int, reset bool) (*ValuationDraft, error) {
	if s.turns == nil || s.turns.sessions == nil || userID <= 0 || sessionID <= 0 {
		return nil, ErrDraftNotFound
	}
	var draft *ValuationDraft
	err := s.turns.sessions.ResolveWorkspaceDraft(ctx, userID, sessionID, func(id string) (string, error) {
		var err error
		if id != "" && !reset {
			draft, err = s.GetDraft(ctx, id)
			if err == nil {
				return id, nil
			}
			if !errors.Is(err, ErrDraftNotFound) {
				return "", err
			}
		}
		draft, err = s.CreateDraft(ctx, &CreateDraftRequest{})
		if err != nil {
			return "", err
		}
		return draft.ID, nil
	})
	if errors.Is(err, aiassistant.ErrWorkspaceSessionNotFound) {
		return nil, ErrDraftNotFound
	}
	return draft, err
}

func (s *valuationChat) saveTurn(ctx context.Context, chat *valuationChatContext, operation, answer string) error {
	return s.sessions.SaveWorkspaceValuationTurn(ctx, chat.userID, chat.sessionID, operation, chat.text, answer)
}

func (s *valuationChat) prepareResult(ctx context.Context, draft *ValuationDraft, op string, model *SuggestionModelResult, result *ValuationSuggestionResult) {
	result.Intent = model.Intent
	result.Reply = "已核对车辆资料。"
	if len(result.Questions) > 1 {
		result.Questions = result.Questions[:1]
	}
	switch model.Intent {
	case "answer":
		result.Reply = strings.TrimSpace(model.Reply)
		if result.Reply == "" || len([]rune(result.Reply)) > 500 || chatMoneyAmount.MatchString(result.Reply) {
			result.Reply = "可以继续询问估值所需资料，或描述车辆后查看参考试算。"
		}
		return
	case "review":
		result.Reply = "请核对车辆草稿。资料齐备后，可以确认正式评估。"
		return
	case "estimate", "update":
	default:
		return
	}
	req, missing := trialRequestFromDraft(draft, op)
	if missing != "" {
		if len(result.Questions) == 0 || model.Intent == "estimate" {
			result.Questions = []string{missing}
		}
		result.Reply = "补充一项资料就能继续核对。"
		return
	}
	if s.reader == nil {
		result.Reply = "参考试算暂不可用，可以继续核对草稿。"
		return
	}
	started := time.Now()
	snapshot, err := s.reader.LoadTrialSnapshot(ctx, req)
	if err == nil {
		var trial TrialResponse
		trial, err = CalculateTrial(ctx, req, snapshot, s.appEnv)
		if err == nil {
			result.Trial = &trial
			result.Reply = trial.Message
			if trial.Status == TrialStatusPriced {
				result.Reply = "已按当前车辆资料完成参考试算。"
				result.Questions = []string{}
			} else if len(trial.MissingFields) > 0 {
				if question := trialMissingQuestion(trial.MissingFields[0]); question != "" {
					result.Questions = []string{question}
				}
			}
			if trialClosedReason(trial.ReasonCode) && len(trial.MissingFields) == 0 {
				result.Questions = []string{}
			}
			if s.metrics != nil {
				measured := trial
				measured.MissingFields = nil
				if len(result.Questions) > 0 {
					measured.MissingFields = result.Questions
				}
				s.metrics.recordMetrics(ctx, req, measured, time.Since(started))
			}
		}
	}
	if err != nil {
		result.Reply = "参考试算暂不可用，可以继续核对草稿。"
	}
}

func trialRequestFromDraft(draft *ValuationDraft, op string) (TrialRequest, string) {
	values := map[string]any{}
	for _, name := range requiredDraftFields {
		if field := draft.Fields[name]; field.State == DraftFieldValue && field.Value != nil {
			values[name] = field.Value
		}
	}
	if field := draft.Fields["factory_year"]; field.State == DraftFieldRange && field.Range != nil {
		values["factory_year_min"] = field.Range.Min
		values["factory_year_max"] = field.Range.Max
	}
	data, err := json.Marshal(values)
	var req TrialRequest
	if err != nil || json.Unmarshal(data, &req) != nil {
		return req, "请核对草稿中的年份和车辆规格。"
	}
	req.RequestID = fmt.Sprintf("chat-%x", sha256.Sum256([]byte(op)))
	req.Policy = "pilot"
	if missing := req.validateMinimum(); len(missing) > 0 {
		if question := trialMissingQuestion(missing[0]); question != "" {
			return req, question
		}
		return req, "请核对草稿中的年份和车辆规格。"
	}
	return req, ""
}

func trialMissingQuestion(name string) string {
	return map[string]string{
		"brand": "这台叉车是什么品牌？", "vehicle_type": "这台叉车属于哪种车型？",
		"tonnage": "这台叉车的额定吨位是多少？", "factory_year_or_range": "大约是哪一年出厂的？也可以提供年份范围。",
		"series": "知道这台叉车的系列吗？", "config_type": "知道这台车的配置类型吗？",
		"mast_type": "门架是什么类型？", "mast_height_mm": "门架的起升高度是多少？",
		"usage_hours": "大约用了多少小时？", "condition_rating": "能确认车辆的车况评级吗？",
		"province": "车辆在哪个省份？", "city": "车辆在哪个城市？",
		"original_paint": "车身还是原厂漆吗？", "has_license_plate": "车辆有车牌吗？",
		"has_registration_certificate": "车辆有登记证吗？", "has_maintenance_records": "有可查的维保记录吗？",
	}[name]
}
