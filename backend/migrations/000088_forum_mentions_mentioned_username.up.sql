-- #3049 回复 @ 提及的「写入时昵称快照」：正文里的 @字面量按写入那一刻的记录落库，
-- 之后用户改名，存量正文仍能靠快照匹配到同一个人（显示名用当前昵称，见 forum_mentions 回查）。
-- 存量行留空串 = 无快照，客户端退化按当前昵称匹配，不做回填。
ALTER TABLE forum_mentions ADD COLUMN mentioned_username character varying(100) NOT NULL DEFAULT '';
