-- Merge taxonomy leaves 调距叉 (mall-c151) + 侧移器 (mall-c152) into
-- 侧移调距叉 (surviving key mall-c151). Redirect every product still assigned
-- to the removed key, in both draft and live, without touching other rows.
UPDATE portal_products AS product
SET draft = CASE WHEN product.draft->>'category' = 'mall-c152'
                 THEN jsonb_set(product.draft, '{category}', '"mall-c151"')
                 ELSE product.draft END,
    live = CASE WHEN product.live->>'category' = 'mall-c152'
                THEN jsonb_set(product.live, '{category}', '"mall-c151"')
                ELSE product.live END,
    version = product.version + 1,
    updated_at = now()
WHERE product.draft->>'category' = 'mall-c152'
   OR product.live->>'category' = 'mall-c152';
