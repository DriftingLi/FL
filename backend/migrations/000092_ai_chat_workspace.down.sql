DROP INDEX uq_ai_chat_valuation_operation;
ALTER TABLE ai_chat_messages DROP COLUMN valuation_operation, DROP COLUMN feature_key;
ALTER TABLE ai_chat_sessions DROP COLUMN valuation_draft_id;
ALTER TABLE valuation_operations DROP COLUMN workspace_session_id;
