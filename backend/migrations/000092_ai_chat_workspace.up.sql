ALTER TABLE ai_chat_sessions ADD COLUMN valuation_draft_id text NOT NULL DEFAULT '';
ALTER TABLE ai_chat_messages ADD COLUMN feature_key text NOT NULL DEFAULT '';
ALTER TABLE ai_chat_messages ADD COLUMN valuation_operation text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX uq_ai_chat_valuation_operation
    ON ai_chat_messages (session_id, valuation_operation, role)
    WHERE valuation_operation <> '';
ALTER TABLE valuation_operations ADD COLUMN workspace_session_id integer NOT NULL DEFAULT 0;
