ALTER TABLE ai_chat_sessions ADD COLUMN agent_key text;
CREATE INDEX idx_ai_chat_sessions_agent ON ai_chat_sessions (user_id, agent_key, updated_at DESC)
    WHERE agent_key IS NOT NULL;
