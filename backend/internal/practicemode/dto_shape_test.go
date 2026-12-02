// 练习流 typed DTO shape-lock（Ticket #225；随练习域 3c-2 搬入）。
// 断言 JSON key 集合与重构前的 map 输出契约逐字一致——前端契约零改动是最高优先级约束。
package practicemode

import (
	"encoding/json"
	"forklift-training/internal/model"
	"forklift-training/internal/questionbank"
	"forklift-training/internal/testutil"
	"testing"
)

func TestPracticeStartResultDTOShapeLock(t *testing.T) {
	// 旧 StartTagPractice/StartSequential 的 map 输出顶层 key：
	// {questions, current_index, total, completed}
	d := PracticeStartResultDTO{
		Questions:    []questionbank.QuestionDTO{{ID: 1}},
		CurrentIndex: 0,
		Total:        5,
		Completed:    0,
	}
	testutil.AssertShapeLock(t, d,
		"questions", "current_index", "total", "completed",
	)
}

func TestProgressResultDTOShapeLock(t *testing.T) {
	// 旧 GetProgress/GetSequentialProgress 的 map 输出顶层 key：
	// {completed, total, current_index, answers_state}；#413 有意扩展 pool_total
	//（实时池总数，学员侧形状零 diff——新增字段对既有调用方不变）。
	d := ProgressResultDTO{
		Completed:    2,
		Total:        10,
		CurrentIndex: 2,
		PoolTotal:    120,
		AnswersState: map[string]any{"a": true},
	}
	testutil.AssertShapeLock(t, d,
		"completed", "total", "current_index", "pool_total", "answers_state",
	)
}

func TestSubmitResultDTOShapeLock_Objective(t *testing.T) {
	// 旧 SubmitAnswer 客观题输出顶层 key：{is_correct, correct_answer, explanation, question_id, user_answer}
	correct := true
	d := SubmitResultDTO{
		IsCorrect:     &correct,
		CorrectAnswer: "A",
		Explanation:   "解析",
		QuestionID:    42,
		UserAnswer:    "A",
	}
	testutil.AssertShapeLock(t, d,
		"is_correct", "correct_answer", "explanation", "question_id", "user_answer",
	)
}

func TestSubmitResultDTOShapeLock_ShortAnswerNoAI(t *testing.T) {
	// 简答题但无 AI 评分：追加 reference_answer / scoring_criteria / max_score
	d := SubmitResultDTO{
		CorrectAnswer:   "参考答案",
		Explanation:     "解析",
		QuestionID:      7,
		UserAnswer:      "作答",
		ReferenceAnswer: "参考答案",
		ScoringCriteria: "评分标准",
		MaxScore:        10,
	}
	testutil.AssertShapeLock(t, d,
		"is_correct", "correct_answer", "explanation", "question_id", "user_answer",
		"reference_answer", "scoring_criteria", "max_score",
	)
}

func TestSubmitResultDTOShapeLock_ShortAnswerWithAI(t *testing.T) {
	// 简答题 + AI 评分：追加 ai_score / ai_comment；降级时追加 ai_fallback
	score := 8.0
	d := SubmitResultDTO{
		CorrectAnswer:   "参考答案",
		Explanation:     "解析",
		QuestionID:      7,
		UserAnswer:      "作答",
		ReferenceAnswer: "参考答案",
		ScoringCriteria: "评分标准",
		MaxScore:        10,
		AIScore:         &score,
		AIComment:       "答得很好",
	}
	testutil.AssertShapeLock(t, d,
		"is_correct", "correct_answer", "explanation", "question_id", "user_answer",
		"reference_answer", "scoring_criteria", "max_score",
		"ai_score", "ai_comment",
	)
	fallback := true
	d.AIFallback = &fallback
	testutil.AssertShapeLock(t, d,
		"is_correct", "correct_answer", "explanation", "question_id", "user_answer",
		"reference_answer", "scoring_criteria", "max_score",
		"ai_score", "ai_comment", "ai_fallback",
	)
}

func TestHistoryResultDTOShapeLock(t *testing.T) {
	// 旧 GetHistory 顶层 key：{total, page, page_size, records}
	// 每条 item：{id, student_id, question_id, is_correct, practice_type, user_answer, created_at}
	// + 可选 question（命中题目时出现）
	item := HistoryItemDTO{
		ID:           1,
		StudentID:    42,
		QuestionID:   99,
		IsCorrect:    true,
		PracticeType: "free",
		UserAnswer:   "A",
		CreatedAt:    "2026-08-01T10:00:00+08:00",
	}
	testutil.AssertShapeLock(t, item,
		"id", "student_id", "question_id", "is_correct", "practice_type", "user_answer", "created_at",
	)
	qd := questionbank.NewQuestionDTO(sampleQuestionForShape(), false)
	item.Question = &qd
	got, _ := json.Marshal(item)
	var asMap map[string]any
	if err := json.Unmarshal(got, &asMap); err != nil {
		t.Fatal(err)
	}
	if _, ok := asMap["question"]; !ok {
		t.Error("命中题目时 JSON 应包含 question key")
	}

	h := HistoryResultDTO{Total: 1, Page: 1, PageSize: 20, Records: []HistoryItemDTO{item}}
	testutil.AssertShapeLock(t, h, "total", "page", "page_size", "records")
}

// sampleQuestionForShape 练习域 shape-lock 参照题目（随练习域 3c-2 从 internal/service/questionbank_fixture_test.go
// 按接缝就地内联；用它构造命中题目的 HistoryItemDTO）。
func sampleQuestionForShape() *model.Question {
	options, _ := json.Marshal([]map[string]string{
		{"A": "选项A"}, {"B": "选项B"}, {"C": "选项C"},
	})
	createdBy := 7
	credID := 3
	return &model.Question{
		ID:              42,
		Type:            "multi_choice",
		Content:         "题干",
		Options:         model.JSONB(options),
		ImageURL:        "https://example.com/q.png",
		Status:          "published",
		RejectReason:    "驳回理由",
		Score:           4,
		CreatedBy:       &createdBy,
		CreatedByType:   "tutor",
		CredentialID:    &credID,
		Answer:          "A,B",
		Explanation:     "解析",
		ReferenceAnswer: "参考答案",
		ScoringCriteria: "评分标准",
	}
}
