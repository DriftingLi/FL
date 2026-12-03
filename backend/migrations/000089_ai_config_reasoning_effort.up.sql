ALTER TABLE ai_configs
    ADD COLUMN reasoning_effort text NOT NULL DEFAULT 'default',
    ADD CONSTRAINT ai_configs_reasoning_effort_check
        CHECK (reasoning_effort IN ('default', 'none', 'low', 'medium', 'high', 'max'));
