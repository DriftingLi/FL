-- #2972 回复 @ 提及事实落表（父票 #2968 补充裁定）：一条回复 @ 一个参与者落一行。
-- 正文保持作者写入的「@昵称 」文字，本表只固化「提到谁」；按 id 现查当前昵称由渲染票负责。
CREATE TABLE forum_mentions (
    id bigserial PRIMARY KEY,
    reply_id bigint NOT NULL REFERENCES forum_replies(id) ON DELETE CASCADE,
    topic_id bigint NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
    mentioned_user_id integer NOT NULL REFERENCES hrwai_users(id) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_forum_mentions_reply_id ON forum_mentions (reply_id);
