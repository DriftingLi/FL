package aiassistant

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"forklift-training/internal/model"
)

const WorkspaceSessionKey = "ai_workspace"

var ErrWorkspaceSessionNotFound = errors.New("workspace session not found")

func (s *Service) ResolveWorkspaceDraft(ctx context.Context, userID, sessionID int, resolve func(string) (string, error)) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var session model.AIChatSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND user_id = ? AND feature_key = ?", sessionID, userID, WorkspaceSessionKey).
			Where("agent_key = ? OR agent_key IS NULL", "valuation").
			First(&session).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrWorkspaceSessionNotFound
			}
			return err
		}
		id, err := resolve(session.ValuationDraftID)
		if err != nil || id == session.ValuationDraftID {
			return err
		}
		return tx.Model(&session).Update("valuation_draft_id", id).Error
	})
}

func (s *Service) SaveWorkspaceValuationTurn(ctx context.Context, userID, sessionID int, operation, input, answer string) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var session model.AIChatSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND user_id = ? AND feature_key = ?", sessionID, userID, WorkspaceSessionKey).
			Where("agent_key = ? OR agent_key IS NULL", "valuation").
			First(&session).Error; err != nil {
			return err
		}
		rows := []model.AIChatMessage{
			{SessionID: sessionID, Role: "user", Content: input, FeatureKey: FeatureValuationDraftSuggest, ValuationOperation: operation},
			{SessionID: sessionID, Role: "assistant", Content: answer, FeatureKey: FeatureValuationDraftSuggest, ValuationOperation: operation},
		}
		insert := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rows)
		if insert.Error != nil || insert.RowsAffected == 0 {
			return insert.Error
		}
		updates := map[string]any{"updated_at": time.Now()}
		if session.Title == "" || session.Title == "新会话" {
			title := []rune(strings.TrimSpace(input))
			if len(title) > 24 {
				title = title[:24]
			}
			updates["title"] = string(title)
		}
		return tx.Model(&session).Updates(updates).Error
	})
}
