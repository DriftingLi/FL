// #2972 契约测试：回复 @ 提及的参与者校验、落表与「回复通知优先」三条去重分支。
// 与 notification_test.go 同装置（SQLite 内存库 + 真 notification.Service），读库断言落库事实。
package forum

import (
	"errors"
	"testing"

	"gorm.io/gorm"

	"forklift-training/internal/model"
)

// countNotifOfType 统计某用户收到的指定类型站内信条数。
func countNotifOfType(t *testing.T, db *gorm.DB, userID int, typ string) int {
	t.Helper()
	var n int64
	if err := db.Model(&model.Notification{}).
		Where("user_id = ? AND type = ?", userID, typ).Count(&n).Error; err != nil {
		t.Fatalf("统计通知失败: %v", err)
	}
	return int(n)
}

// mentionCount 统计某条回复落下的提及行数。
func mentionCount(t *testing.T, db *gorm.DB, replyID int64) int {
	t.Helper()
	var n int64
	if err := db.Model(&model.ForumMention{}).Where("reply_id = ?", replyID).Count(&n).Error; err != nil {
		t.Fatalf("统计提及失败: %v", err)
	}
	return int(n)
}

// seedMentionParticipants 播种楼主 + 两个已回复者（都是本帖参与者），返回 svc/db 与三人。
// commenter 与 third 各先发一条顶层回复，使其成为「已回复者」；这些初始回复给楼主发的
// forum_reply 通知不计入各用例——用例只按 type 精确统计。
func seedMentionParticipants(t *testing.T) (*Service, *gorm.DB, *model.HrwaiUser, *model.HrwaiUser, *model.HrwaiUser, *model.ForumTopic) {
	t.Helper()
	svc, db, _ := newForumTestSvc(t)
	author := seedForumUser(t, db, "mention-author")
	commenter := seedForumUser(t, db, "mention-commenter")
	third := seedForumUser(t, db, "mention-third")
	topic := seedNotificationTopic(t, db, author, "提及测试帖")
	for _, uid := range []int{commenter.ID, third.ID} {
		if _, err := svc.ReplyTopic(ReplyTopicInput{UserID: uid, TopicID: topic.ID, Content: "占楼"}); err != nil {
			t.Fatalf("播种参与者回复失败: %v", err)
		}
	}
	return svc, db, author, commenter, third, topic
}

// 分支 1：楼主被回复——被 @ 的楼主已被「帖子有新回复」覆盖，不再发 forum_mention。
func TestForumMentionDedup_TopicOwnerCovered(t *testing.T) {
	svc, db, author, commenter, _, topic := seedMentionParticipants(t)
	beforeReply := countNotifOfType(t, db, author.ID, "forum_reply")
	beforeMention := countNotifOfType(t, db, author.ID, "forum_mention")

	reply, err := svc.ReplyTopic(ReplyTopicInput{
		UserID: commenter.ID, TopicID: topic.ID, Content: "楼主请看",
		MentionedUserIDs: []int64{int64(author.ID)},
	})
	if err != nil {
		t.Fatalf("回复失败: %v", err)
	}
	if got := mentionCount(t, db, reply.ID); got != 1 {
		t.Fatalf("提及应落 1 行，得到 %d", got)
	}
	if got := countNotifOfType(t, db, author.ID, "forum_reply"); got != beforeReply+1 {
		t.Fatalf("楼主应收到 1 条回复通知，得到增量 %d", got-beforeReply)
	}
	if got := countNotifOfType(t, db, author.ID, "forum_mention"); got != beforeMention {
		t.Fatalf("楼主已被回复通知覆盖，不应再收到提及通知，得到 %d", got)
	}
}

// 分支 2：楼中楼被回复人——被 @ 的被回复人已被「回复有新回复」覆盖，不再发 forum_mention。
func TestForumMentionDedup_ParentAuthorCovered(t *testing.T) {
	svc, db, _, commenter, third, topic := seedMentionParticipants(t)

	// 找到 commenter 那条顶层回复作为 parent（播种时发的「占楼」）。
	var parent model.ForumReply
	if err := db.Where("topic_id = ? AND user_id = ?", topic.ID, commenter.ID).First(&parent).Error; err != nil {
		t.Fatalf("查被回复的回复失败: %v", err)
	}
	beforeReply := countNotifOfType(t, db, commenter.ID, "forum_reply")
	beforeMention := countNotifOfType(t, db, commenter.ID, "forum_mention")

	reply, err := svc.ReplyTopic(ReplyTopicInput{
		UserID: third.ID, TopicID: topic.ID, Content: "追问", ParentReplyID: &parent.ID,
		MentionedUserIDs: []int64{int64(commenter.ID)},
	})
	if err != nil {
		t.Fatalf("楼中楼回复失败: %v", err)
	}
	if got := mentionCount(t, db, reply.ID); got != 1 {
		t.Fatalf("提及应落 1 行，得到 %d", got)
	}
	if got := countNotifOfType(t, db, commenter.ID, "forum_reply"); got != beforeReply+1 {
		t.Fatalf("被回复人应收到 1 条楼中楼通知，得到增量 %d", got-beforeReply)
	}
	if got := countNotifOfType(t, db, commenter.ID, "forum_mention"); got != beforeMention {
		t.Fatalf("被回复人已被回复通知覆盖，不应再收到提及通知，得到 %d", got)
	}
}

// 分支 3：纯被 @——被 @ 的人不在回复链上（既非楼主也非被回复人），发 forum_mention。
func TestForumMentionDedup_PureMention(t *testing.T) {
	svc, db, _, commenter, third, topic := seedMentionParticipants(t)
	before := countNotifOfType(t, db, third.ID, "forum_mention")

	reply, err := svc.ReplyTopic(ReplyTopicInput{
		UserID: commenter.ID, TopicID: topic.ID, Content: "@一下第三人",
		MentionedUserIDs: []int64{int64(third.ID)},
	})
	if err != nil {
		t.Fatalf("回复失败: %v", err)
	}
	if got := mentionCount(t, db, reply.ID); got != 1 {
		t.Fatalf("提及应落 1 行，得到 %d", got)
	}
	if got := countNotifOfType(t, db, third.ID, "forum_mention"); got != before+1 {
		t.Fatalf("纯被 @ 应收到 1 条提及通知，得到增量 %d", got-before)
	}
	// 落表字段正确（reply_id / topic_id / mentioned_user_id）。
	var m model.ForumMention
	if err := db.Where("reply_id = ?", reply.ID).First(&m).Error; err != nil {
		t.Fatalf("查提及行失败: %v", err)
	}
	if m.TopicID != topic.ID || m.MentionedUserID != third.ID {
		t.Fatalf("提及行字段不符: %+v", m)
	}
	if m.CreatedAt.IsZero() {
		t.Fatal("提及行 created_at 未落")
	}
}

// 自己 @ 自己 + 重复 id 都剔除：不落提及行、不发提及通知。
func TestForumMentionSelfAndDuplicateSkipped(t *testing.T) {
	svc, db, _, commenter, _, topic := seedMentionParticipants(t)
	before := countNotifOfType(t, db, commenter.ID, "forum_mention")

	reply, err := svc.ReplyTopic(ReplyTopicInput{
		UserID: commenter.ID, TopicID: topic.ID, Content: "自言自语",
		MentionedUserIDs: []int64{int64(commenter.ID), int64(commenter.ID)},
	})
	if err != nil {
		t.Fatalf("回复失败: %v", err)
	}
	if got := mentionCount(t, db, reply.ID); got != 0 {
		t.Fatalf("自己 @ 自己不应落提及行，得到 %d", got)
	}
	if got := countNotifOfType(t, db, commenter.ID, "forum_mention"); got != before {
		t.Fatalf("自己 @ 自己不应收到提及通知，得到 %d", got)
	}
}

// 非本帖参与者被 @：服务端拒绝，回复整体不落（不信任前端）。
func TestForumMentionRejectsNonParticipant(t *testing.T) {
	svc, db, _, commenter, _, topic := seedMentionParticipants(t)
	outsider := seedForumUser(t, db, "mention-outsider")

	_, err := svc.ReplyTopic(ReplyTopicInput{
		UserID: commenter.ID, TopicID: topic.ID, Content: "@了外人",
		MentionedUserIDs: []int64{int64(outsider.ID)},
	})
	if !errors.Is(err, ErrMentionNotParticipant) {
		t.Fatalf("应拒绝非参与者，得到 %v", err)
	}
	var n int64
	if err := db.Model(&model.ForumReply{}).Where("topic_id = ? AND content = ?", topic.ID, "@了外人").Count(&n).Error; err != nil {
		t.Fatalf("查回复失败: %v", err)
	}
	if n != 0 {
		t.Fatal("非参与者被 @ 的回复不应落库")
	}
}

// 昵称/用户查不到（user id 不存在于 hrwai_users）：行为写死为按 ErrMentionNotParticipant 拒绝
// （username 有唯一约束，只有「找不到」没有「歧义」）。
func TestForumMentionRejectsUnknownUser(t *testing.T) {
	svc, _, _, commenter, _, topic := seedMentionParticipants(t)

	_, err := svc.ReplyTopic(ReplyTopicInput{
		UserID: commenter.ID, TopicID: topic.ID, Content: "@了不存在的人",
		MentionedUserIDs: []int64{99999999},
	})
	if !errors.Is(err, ErrMentionNotParticipant) {
		t.Fatalf("查不到的用户应按参与者校验拒绝，得到 %v", err)
	}
}

// #3049 快照：写入时把被提及人的当时昵称落库；改名后详情仍按 user_id 指向同一人，
// username 返回**当前**昵称、mentioned_username 保留写入时快照。
func TestForumMentionSnapshotSurvivesRename(t *testing.T) {
	svc, db, _, commenter, third, topic := seedMentionParticipants(t)
	oldName := third.Username

	reply, err := svc.ReplyTopic(ReplyTopicInput{
		UserID: commenter.ID, TopicID: topic.ID, Content: "@" + oldName + " 请看",
		MentionedUserIDs: []int64{int64(third.ID)},
	})
	if err != nil {
		t.Fatalf("回复失败: %v", err)
	}
	var m model.ForumMention
	if err := db.Where("reply_id = ?", reply.ID).First(&m).Error; err != nil {
		t.Fatalf("查提及行失败: %v", err)
	}
	if m.MentionedUsername != oldName {
		t.Fatalf("写入时应落当时昵称快照 %q，得到 %q", oldName, m.MentionedUsername)
	}
	if len(reply.Mentions) != 1 || reply.Mentions[0].UserID != third.ID {
		t.Fatalf("新建回复的 DTO 应带 1 条提及，得到 %+v", reply.Mentions)
	}

	newName := oldName + "-renamed"
	if err := db.Model(&model.HrwaiUser{}).Where("id = ?", third.ID).Update("username", newName).Error; err != nil {
		t.Fatalf("改昵称失败: %v", err)
	}
	detail, err := svc.GetTopic(TopicDetailInput{TopicID: topic.ID, ViewerID: commenter.ID, Page: 1, PageSize: 50})
	if err != nil {
		t.Fatalf("读详情失败: %v", err)
	}
	var got *ForumMentionDTO
	for i := range detail.Replies {
		if detail.Replies[i].ID != reply.ID {
			continue
		}
		for j := range detail.Replies[i].Mentions {
			if detail.Replies[i].Mentions[j].UserID == third.ID {
				got = &detail.Replies[i].Mentions[j]
			}
		}
	}
	if got == nil {
		t.Fatalf("详情回复 %d 未回填提及", reply.ID)
	}
	if got.Username != newName {
		t.Fatalf("username 应为当前昵称 %q，得到 %q", newName, got.Username)
	}
	if got.MentionedUsername != oldName {
		t.Fatalf("mentioned_username 应保留快照 %q，得到 %q", oldName, got.MentionedUsername)
	}
}
