ALTER TABLE featured_content
    DROP CONSTRAINT featured_content_language_check;

ALTER TABLE featured_content
    ADD CONSTRAINT featured_content_language_check CHECK (language IN ('zh', 'en', 'ru'));
