-- 用户自定义模型补齐思考强度（与管理端 ai_configs 同口径）。
-- 为什么必须补：ResolveChatSettings 的 user 分支此前不带档位，同一个功能「管理员配的模型能设
-- 档位、用户自配的不能」，是一处持续的口径分叉。存量行按 default 落，语义是「跟随服务商」。
ALTER TABLE ai_user_models
    ADD COLUMN reasoning_effort text NOT NULL DEFAULT 'default',
    ADD CONSTRAINT ai_user_models_reasoning_effort_check
        CHECK (reasoning_effort IN ('default', 'none', 'low', 'medium', 'high', 'max'));
