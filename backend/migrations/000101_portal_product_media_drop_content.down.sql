-- 回退：只恢复列结构（可空），不回填数据；数据需从备份恢复。
ALTER TABLE portal_product_media ADD COLUMN content bytea;
