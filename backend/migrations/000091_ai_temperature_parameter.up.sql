-- 采样温度（可空）：NULL = 用上游默认，不写死 0/1 之类的数。
-- 两张表一起加，理由同 000090：管理端配置与用户自定义模型的参数面不许再分叉。
-- numeric(3,2) 覆盖 0.00..2.00（厂商取值范围 0..2），两位小数足够表达 0.1 / 0.3 / 0.7 这类口径。
ALTER TABLE ai_configs ADD COLUMN temperature numeric(3,2);
ALTER TABLE ai_user_models ADD COLUMN temperature numeric(3,2);
