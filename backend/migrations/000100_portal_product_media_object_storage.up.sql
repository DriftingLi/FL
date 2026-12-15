-- 官网产品图片迁到对象存储：字节列改可空，新增对象 URL 与字节数。
-- content 保留给遗留行与回滚窗口；回填完成后的 drop 走独立迁移 000101。
ALTER TABLE portal_product_media ALTER COLUMN content DROP NOT NULL;
ALTER TABLE portal_product_media ADD COLUMN storage_url text NOT NULL DEFAULT '';
ALTER TABLE portal_product_media ADD COLUMN byte_size bigint NOT NULL DEFAULT 0;
CREATE INDEX portal_product_media_storage_url_idx ON portal_product_media (storage_url) WHERE storage_url <> '';
