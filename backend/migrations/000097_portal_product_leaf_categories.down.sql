-- Only mall-c262 is unavailable in taxonomy v1. The other leaf assignments
-- are valid there and may have been set manually before this migration.
UPDATE portal_products
SET draft = CASE WHEN draft->>'category' = 'mall-c262'
                 THEN jsonb_set(draft, '{category}', '"loaders"')
                 ELSE draft END,
    live = CASE WHEN live->>'category' = 'mall-c262'
                THEN jsonb_set(live, '{category}', '"loaders"')
                ELSE live END,
    version = version + 1,
    updated_at = now()
WHERE draft->>'category' = 'mall-c262' OR live->>'category' = 'mall-c262';
