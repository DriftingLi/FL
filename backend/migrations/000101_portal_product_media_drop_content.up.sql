-- 000101：官网产品图片已全部回填到对象存储（#portal-media，2026-12-15 生产 421/421）。
-- 删除遗留 bytea 列与回退读代码；回滚需从 pg_dump 恢复 content 列数据。
ALTER TABLE portal_product_media DROP COLUMN content;
