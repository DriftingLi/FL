-- #2976 上传即转：docx 正文块与转换状态（ADR-0114）。
-- 键是 docx 原文 URL：每次上传生成不可变的新 URL，故「这篇文件转成什么」只有一份事实，
-- 文章侧按 docx_url 关联读取，不再复制一份状态到 featured_content 上。
CREATE TABLE featured_docx_conversion (
    docx_url VARCHAR(500) PRIMARY KEY,
    status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
    error TEXT NOT NULL DEFAULT '',
    blocks JSONB,
    media JSONB NOT NULL DEFAULT '[]'::jsonb,
    attempted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- 已就绪必须有产物：否则消费端会在「就绪」上读到空正文
    CHECK (status <> 'ready' OR blocks IS NOT NULL)
);

CREATE INDEX idx_featured_docx_conversion_status ON featured_docx_conversion (status);
