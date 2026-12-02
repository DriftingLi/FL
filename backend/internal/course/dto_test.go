// Package course 测试：课程 DTO shape-lock（B5 决策 D6）。
// 断言 JSON key 集合与 B5 前的 map 契约逐字一致——前端契约零改动是最高优先级约束。
package course

import (
	"forklift-training/internal/coerce"
	"forklift-training/internal/testutil"
	"testing"
)

func sampleCourseDTO() CourseDTO {
	return CourseDTO{
		CourseID:              1,
		CourseType:            "video",
		Name:                  "叉车基础",
		Description:           "描述",
		CoverImage:            "/static/uploads/covers/1.png",
		Duration:              120,
		CredentialID:          coerce.IntPtr(1),
		SpecialtyID:           coerce.IntPtr(1),
		LevelID:               coerce.IntPtr(2),
		TheoryHours:           20,
		PracticeHours:         10,
		CertificateTemplateID: nil,
		SortOrder:             3,
		Status:                1,
		CreatedAt:             "2026-08-01T10:00:00",
	}
}

func TestCourseDTOShapeLock(t *testing.T) {
	c := sampleCourseDTO()
	// 未填充的可选字段（chapter_count 等）省略；created_at 等必填字段恒在（is_hot/is_featured 恒在，不 omitempty）
	testutil.AssertShapeLock(t, c,
		"course_id", "name", "course_type", "description", "cover_image", "credential_id", "duration",
		"is_featured", "is_hot",
		"specialty_id", "level_id", "theory_hours", "practice_hours",
		"certificate_template_id", "sort_order", "status", "created_at",
	)

	// 列表/详情填充路径：chapter_count / prerequisite_course_ids 恒存在（含 0 与空数组）
	zero := int64(0)
	c.ChapterCount = &zero
	ids := []int{}
	c.PrerequisiteCourseIDs = &ids
	testutil.AssertShapeLock(t, c,
		"course_id", "name", "course_type", "description", "cover_image", "credential_id", "duration",
		"is_featured", "is_hot",
		"specialty_id", "level_id", "theory_hours", "practice_hours",
		"certificate_template_id", "sort_order", "status", "created_at",
		"chapter_count", "prerequisite_course_ids",
	)
	if b, _ := marshalJSON(t, c); string(b) != `{"certificate_template_id":null,"chapter_count":0,"cover_image":"/static/uploads/covers/1.png","course_id":1,"course_type":"video","created_at":"2026-08-01T10:00:00","credential_id":1,"description":"描述","duration":120,"is_featured":false,"is_hot":false,"level_id":2,"name":"叉车基础","practice_hours":10,"prerequisite_course_ids":[],"sort_order":3,"specialty_id":1,"status":1,"theory_hours":20}` {
		t.Fatalf("course 序列化与旧 map 契约不符（含 null/空数组语义）: %s", b)
	}

	// 详情元数据填充路径
	c.CertificateName = "测试证书"
	c.Specialty = &SpecialtyBriefDTO{SpecialtyID: 1, Code: "mt", Name: "维修"}
	c.Level = &LevelBriefDTO{LevelID: 2, Code: "bg", Name: "入门"}
	c.CertificateTemplate = &CertificateTemplateDTO{ID: 1, Code: "C1", Name: "证书", Description: "", ValidityDays: 365, TemplateURL: "https://x/t.pdf"}
	c.Prerequisites = &[]CourseBriefDTO{{CourseID: 9, Name: "前置"}}
	c.StudentCount = &zero
	chs := []ChapterDTO{}
	c.Chapters = &chs
	testutil.AssertShapeLock(t, c,
		"course_id", "name", "course_type", "description", "cover_image", "credential_id", "duration",
		"is_featured", "is_hot",
		"specialty_id", "level_id", "theory_hours", "practice_hours",
		"certificate_template_id", "sort_order", "status", "created_at",
		"chapter_count", "prerequisite_course_ids", "certificate_name",
		"specialty", "level", "certificate_template", "prerequisites",
		"student_count", "chapters",
	)
}

func TestChapterDTOShapeLock(t *testing.T) {
	ch := ChapterDTO{
		ChapterID: 1, CourseID: 1, Title: "第一章", Content: "正文",
		ContentType: "text", FileURL: "", Description: "", Duration: 30, OrderNum: 1,
		CreatedAt: "2026-08-01T10:00:00",
	}
	testutil.AssertShapeLock(t, ch,
		"chapter_id", "course_id", "title", "content",
		"content_type", "file_url", "description", "duration", "order_num", "created_at",
	)

	// 章节详情：files 恒存在（含空数组）+ 上下章 ID（null 语义）+ study_status
	// + resume_position（ADR-0062 决策 11 的加性新 key，契约只增不破 / ADR-0048）
	detail := ChapterDetailDTO{
		ChapterDTO:        ch,
		Files:             []ChapterFileDTO{},
		PreviousChapterID: nil,
		NextChapterID:     nil,
		StudyStatus:       "not_started",
	}
	testutil.AssertShapeLock(t, detail,
		"chapter_id", "course_id", "title", "content",
		"content_type", "file_url", "description", "duration", "order_num", "created_at",
		"files", "previous_chapter_id", "next_chapter_id", "study_status", "resume_position",
	)
}

func TestChapterFileDTOShapeLock(t *testing.T) {
	// legacy 兼容条目：file_id=0、chapter_id=int（非 null）
	legacy := ChapterFileDTO{
		ChapterID: coerce.IntPtr(1), ContentType: "document", CreatedAt: "2026-08-01T10:00:00",
		FileID: 0, FileName: "a.pdf", FileSize: 0, FileURL: "/static/uploads/chapters/a.pdf",
	}
	testutil.AssertShapeLock(t, legacy,
		"chapter_id", "content_type", "created_at", "file_id", "file_name", "file_size", "file_url",
	)

	// chapter_file 表条目：chapter_id 为 null 时 key 仍在（null 语义）
	noChapter := ChapterFileDTO{
		ContentType: "ppt", CreatedAt: "2026-08-01T10:00:00",
		FileID: 2, FileName: "b.ppt", FileSize: 1024, FileURL: "/static/uploads/chapters/b.ppt",
	}
	testutil.AssertShapeLock(t, noChapter,
		"chapter_id", "content_type", "created_at", "file_id", "file_name", "file_size", "file_url",
	)
	if b, _ := marshalJSON(t, noChapter); string(b) != `{"chapter_id":null,"content_type":"ppt","created_at":"2026-08-01T10:00:00","file_id":2,"file_name":"b.ppt","file_size":1024,"file_url":"/static/uploads/chapters/b.ppt"}` {
		t.Fatalf("chapter_file 序列化与旧 map 契约不符（chapter_id 为 null）: %s", b)
	}
}

func TestCourseEnvelopeDTOShapeLock(t *testing.T) {
	detail := CourseDetailDTO{CourseInfo: sampleCourseDTO(), Chapters: []ChapterDTO{}, Progress: 0}
	// ADR-0017：学习位置与完成状态并入课程详情信封。
	testutil.AssertShapeLock(t, detail, "course_info", "chapters", "progress",
		"is_enrolled", "completed_chapters", "last_chapter_id", "last_position", "last_studied_at")

	admin := AdminCourseDetailDTO{CourseDTO: sampleCourseDTO(), Chapters: []ChapterDTO{}}
	keys := testutil.TopLevelKeys(t, admin)
	for _, k := range []string{"course_id", "name", "chapters"} {
		if !keys[k] {
			t.Errorf("管理端课程详情缺少 key: %s", k)
		}
	}

	tutor := TutorCourseChaptersDTO{Course: sampleCourseDTO(), Chapters: []ChapterDTO{}}
	testutil.AssertShapeLock(t, tutor, "course", "chapters")

	slides := ChapterSlidesDTO{ChapterID: 1, Slides: []string{}}
	testutil.AssertShapeLock(t, slides, "chapter_id", "slides")

	progress := StudyProgressDTO{RecordID: 1, Progress: 50.5, StudyDuration: 30}
	testutil.AssertShapeLock(t, progress, "record_id", "progress", "study_duration", "completed_chapters")

	page := CoursePageResult{Courses: []CourseDTO{sampleCourseDTO()}, Page: 1, Pages: 1, Total: 1}
	testutil.AssertShapeLock(t, page, "courses", "page", "pages", "total")
}
