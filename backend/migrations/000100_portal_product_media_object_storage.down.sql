-- 回退：仅当尚没有任何新格式行（content IS NULL）时可用；否则 SET NOT NULL 会失败。
DROP INDEX IF EXISTS portal_product_media_storage_url_idx;
ALTER TABLE portal_product_media DROP COLUMN byte_size;
ALTER TABLE portal_product_media DROP COLUMN storage_url;
ALTER TABLE portal_product_media ALTER COLUMN content SET NOT NULL;
