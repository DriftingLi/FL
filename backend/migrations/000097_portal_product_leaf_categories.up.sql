UPDATE portal_products AS product
SET draft = CASE WHEN product.draft->>'category' = mapping.old_category
                 THEN jsonb_set(product.draft, '{category}', to_jsonb(mapping.new_category))
                 ELSE product.draft END,
    live = CASE WHEN product.live->>'category' = mapping.old_category
                THEN jsonb_set(product.live, '{category}', to_jsonb(mapping.new_category))
                ELSE product.live END,
    version = product.version + 1,
    updated_at = now()
FROM (VALUES
    ('sy75c',    'excavators', 'mall-c253'),
    ('sy215c-s', 'excavators', 'mall-c255'),
    ('sy205c-s', 'excavators', 'mall-c255'),
    ('sy265c-s', 'excavators', 'mall-c257'),
    ('sy305h-s', 'excavators', 'mall-c258'),
    ('sy485h-s', 'excavators', 'mall-c258'),
    ('lg855t-e', 'loaders',    'mall-c250'),
    ('sw955k-s', 'loaders',    'mall-c262'),
    ('956gf',    'loaders',    'mall-c262'),
    ('955t',     'loaders',    'mall-c262'),
    ('956t',     'loaders',    'mall-c262'),
    ('955gf',    'loaders',    'mall-c262')
) AS mapping(code, old_category, new_category)
WHERE product.code = mapping.code
  AND (product.draft->>'category' = mapping.old_category
    OR product.live->>'category' = mapping.old_category);
