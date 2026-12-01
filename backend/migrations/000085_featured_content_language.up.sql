ALTER TABLE featured_content
    ADD COLUMN language VARCHAR(8) NOT NULL DEFAULT 'zh' CHECK (language IN ('zh', 'en'));

UPDATE featured_content SET language = 'en' WHERE category = 'english';

CREATE INDEX idx_featured_content_language_category ON featured_content (language, category);
