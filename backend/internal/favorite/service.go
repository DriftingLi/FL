// 本文件：通用收藏（ADR-0018）—— target_type + target_id 多态收藏，
// 覆盖 course/chapter/question/featured/topic/job；user+type+id 唯一约束保证幂等。
package favorite

import (
	"errors"
	"strings"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/clock"
	"forklift-training/internal/course"
	"forklift-training/internal/featured"
	"forklift-training/internal/job"
	"forklift-training/internal/model"
	"forklift-training/internal/questionbank"
	"forklift-training/internal/scope"
	"forklift-training/internal/textx"
	"forklift-training/internal/timefmt"
	"forklift-training/pkg/paging"
	"forklift-training/pkg/response"
)

// 收藏对象类型（多态 target_type）。
const (
	FavoriteTargetCourse   = "course"
	FavoriteTargetChapter  = "chapter"
	FavoriteTargetQuestion = "question"
	FavoriteTargetFeatured = "featured"
	FavoriteTargetTopic    = "topic"
	FavoriteTargetJob      = "job"
)

// Service 通用收藏服务。
type Service struct {
	db     *gorm.DB
	logger *zap.Logger
}

// NewService 构造通用收藏服务。
func NewService(db *gorm.DB, logger *zap.Logger) *Service {
	return &Service{db: db, logger: logger}
}

// FavoriteDTO 收藏条目（带目标快照：标题/封面，目标已删除时该行不出现）。
type FavoriteDTO struct {
	FavoriteID int64  `json:"favorite_id"`
	TargetType string `json:"target_type"`
	TargetID   int    `json:"target_id"`
	// CourseID 目标所属课程ID：**仅 target_type = chapter 有意义** —— 章节落点
	// `chapter-view` 要 `course_id` + `chapter_id` 两个键（ADR-0014），而收藏表只存 target_id。
	// 其余类型恒为 0（不适用，不是「未知」）；键恒在、非 null（0 哨兵口径见 #1089 Q2）。
	CourseID  int    `json:"course_id"`
	Title     string `json:"title"`
	Cover     string `json:"cover"`
	CreatedAt string `json:"created_at"`
	// Company / Region 仅 target_type = job 有意义（职位卡最小字段）；其余类型省略该键（x-optional）。
	Company string `json:"company,omitempty" extensions:"x-optional"`
	Region  string `json:"region,omitempty" extensions:"x-optional"`
	// Tags 题库标签（法规/结构/液压…），收藏面按它在「题目」类型内部下钻一层，只有 question 有值；
	// 其余类型与无标签的题一律发 `[]`（nonnil 表态：集合出口不吐 null，客户端不必判空再遍历）。
	// 一题多标签时顺序按标签 sort_order。
	Tags []FavoriteTagDTO `json:"tags" nullability:"nonnil"`
}

// FavoriteTagDTO 题库标签的最小引用（下钻分组用，不带描述等编辑面字段）。
type FavoriteTagDTO struct {
	TagID   int    `json:"tag_id"`
	TagName string `json:"tag_name"`
}

// FavoritePageResult 收藏分页结果。
type FavoritePageResult struct {
	Page      int           `json:"page"`
	Pages     int           `json:"pages"`
	Total     int64         `json:"total"`
	Favorites []FavoriteDTO `json:"favorites" nullability:"nonnil"`
}

// favoriteTargetMeta 目标快照。
type favoriteTargetMeta struct {
	Title string
	Cover string
	// CourseID 目标所属课程（仅章节有意义，其余类型为 0）；与 FavoriteDTO.CourseID 同口径。
	CourseID int
	// Company / Region 仅职位有意义（职位卡最小字段），其余类型为空串。
	Company string
	Region  string
	Found   bool
}

// validateFavoriteTarget 校验收藏目标类型合法且存在/可见。
// 课程要求已发布且挂载（挂载不变式与学员端列表口径一致）；题目要求**在题库池内**；
// 精选内容要求已发布；**章节的可见性跟随所属课程**（已发布 + 挂载不变式，与搜索的章节分区同一
// 谓词，见 #1132 —— course_mount_scope.go 的自述早已把「收藏目标校验」列为该谓词的消费方）；
// 帖子仅要求存在。
//
// 读面（favoriteTargetsMeta / List）**保持快照口径不变**：写时校验、读到的是当时的快照，
// 目标日后下架不会让收藏行消失（course 支的既有形状即如此）。
//
// qScope（ADR-0062 决策 4）只在题目支生效：修复前这里手拼 `status = 'published'`，
// 既不排源标记真题题也不分当前证件 ⇒ 收藏一道真题题后，经 GET /api/favorites 的题干快照
// 就把「真题题只经真题卷出现」的口径破了。题目支的判据宿主从此在 question_pool_scope.go。
// 收藏域的业务事实（ADR-0065 决策 7 的连带件）：`validateFavoriteTarget` 的五条支从前都把
// 查询错误丢在 Count 上，「问不出能不能收藏」对外与「不能收藏」同一形状。要让故障落 500，
// 这五条必须各有名字——否则它们会跟故障一起被推到默认面上。
var (
	ErrFavTargetCourseRejected   = errors.New("课程不存在或不可收藏")
	ErrFavTargetChapterRejected  = errors.New("章节不存在或不可收藏")
	ErrFavTargetQuestionRejected = errors.New("题目不存在或不可收藏")
	ErrFavTargetFeaturedRejected = errors.New("内容不存在或不可收藏")
	ErrFavTargetTopicNotFound    = errors.New("帖子不存在")
	ErrFavTargetJobRejected      = errors.New("职位不存在或已停止招聘")
	ErrFavTargetTypeUnsupported  = errors.New("收藏类型仅支持 course/chapter/question/featured/topic/job")
	// ErrFavTagFilterRequiresQuestion tag_id 过滤只在「收藏的题目」这一支有意义：
	// 标签是题库的维度，课程/章节/职位没有，静默忽略会让调用方以为过滤生效了。
	ErrFavTagFilterRequiresQuestion = errors.New("tag_id 过滤仅支持 target_type=question")
	ErrFavTargetIDInvalid           = errors.New("收藏目标 ID 无效")
	ErrFavoriteNotFound             = errors.New("收藏不存在")
)

func validateFavoriteTarget(db *gorm.DB, targetType string, targetID int, qScope questionbank.QuestionReadScope) error {
	// 五条支的「查不动」一律上抛，不再被 `cnt == 0` 咽成「不存在」（ADR-0065 决策 7）。
	// 这里原本是**同一个函数里五种漏法**：course/question 两支把错误丢在单点内部、
	// chapter/featured/topic 三支把错误丢在 Count 的返回值上——只修其中两支，剩下三支仍会让
	// 「问不出能不能收藏」对外长得像「不能收藏」，那把档位台账就是有缝的锁。
	switch targetType {
	case FavoriteTargetCourse:
		// 复用学员可见性单点的 by-id 形态（ADR-0058），不在此手拼谓词。
		visible, err := course.CourseVisibleByID(db, targetID)
		if err != nil {
			return err
		}
		if !visible {
			return ErrFavTargetCourseRejected
		}
	case FavoriteTargetChapter:
		var cnt int64
		// 章节可见性跟随课程：谓词复用挂载不变式单点，不手拼（#1132）。
		mounted := course.PublishedCategoryCourseScope(db.Model(&model.Course{}).Select("course_id"))
		if err := db.Model(&model.Chapter{}).Where("chapter_id = ? AND course_id IN (?)", targetID, mounted).Count(&cnt).Error; err != nil {
			return err
		}
		if cnt == 0 {
			return ErrFavTargetChapterRejected
		}
	case FavoriteTargetQuestion:
		// 题目支：题库池 by-id 判定（published + 排源标记真题题 + 当前证件），单点复用不手拼。
		visible, err := qScope.VisibleByID(db, targetID)
		if err != nil {
			return err
		}
		if !visible {
			return ErrFavTargetQuestionRejected
		}
	case FavoriteTargetFeatured:
		var cnt int64
		if err := featured.ChineseFeaturedScope(db.Model(&model.FeaturedContent{})).
			Where("content_id = ? AND status = 1", targetID).Count(&cnt).Error; err != nil {
			return err
		}
		if cnt == 0 {
			return ErrFavTargetFeaturedRejected
		}
	case FavoriteTargetTopic:
		var cnt int64
		if err := db.Model(&model.ForumTopic{}).Where("id = ?", targetID).Count(&cnt).Error; err != nil {
			return err
		}
		if cnt == 0 {
			return ErrFavTargetTopicNotFound
		}
	case FavoriteTargetJob:
		// 学员侧只认「在招且未被强制下架」：closed / forced_offline 与不存在同对待，
		// 收藏面因此不会给出一个点进去是下架页的坏链接（#2067 的失效口径＝过滤）。
		var cnt int64
		if err := job.VisibleToStudentScope(db.Model(&model.JobPosting{})).
			Where("id = ?", targetID).Count(&cnt).Error; err != nil {
			return err
		}
		if cnt == 0 {
			return ErrFavTargetJobRejected
		}
	default:
		return ErrFavTargetTypeUnsupported
	}
	return nil
}

// favoriteTargetsMeta 批量回填目标快照（按类型分组查询，消除 N+1）。
func favoriteTargetsMeta(db *gorm.DB, targetType string, ids []int) map[int]favoriteTargetMeta {
	result := make(map[int]favoriteTargetMeta, len(ids))
	if len(ids) == 0 {
		return result
	}
	switch targetType {
	case FavoriteTargetCourse:
		var rows []model.Course
		db.Select("course_id, name, cover_image").Where("course_id IN ?", ids).Find(&rows)
		for _, r := range rows {
			result[r.CourseID] = favoriteTargetMeta{Title: r.Name, Cover: r.CoverImage, Found: true}
		}
	case FavoriteTargetChapter:
		var rows []model.Chapter
		// course_id 在**同一次查询**里一并取回（章节落点需要它，不新增往返）。
		db.Select("chapter_id, course_id, title").Where("chapter_id IN ?", ids).Find(&rows)
		for _, r := range rows {
			result[r.ChapterID] = favoriteTargetMeta{Title: r.Title, CourseID: r.CourseID, Found: true}
		}
	case FavoriteTargetQuestion:
		var rows []model.Question
		db.Select("id, content, image_url").Where("id IN ?", ids).Find(&rows)
		for _, r := range rows {
			result[r.ID] = favoriteTargetMeta{Title: textx.Snippet(r.Content, 50), Cover: r.ImageURL, Found: true}
		}
	case FavoriteTargetFeatured:
		var rows []model.FeaturedContent
		db.Select("content_id, title, cover_image").Where("content_id IN ?", ids).Find(&rows)
		for _, r := range rows {
			result[r.ContentID] = favoriteTargetMeta{Title: r.Title, Cover: r.CoverImage, Found: true}
		}
	case FavoriteTargetTopic:
		var rows []model.ForumTopic
		db.Select("id, title").Where("id IN ?", ids).Find(&rows)
		for _, r := range rows {
			result[int(r.ID)] = favoriteTargetMeta{Title: r.Title, Found: true}
		}
	case FavoriteTargetJob:
		var jobs []model.JobPosting
		// 与写时校验同一判据：下架/强制下线的职位在这一支也查不回来 ⇒ 列表里不出现。
		job.VisibleToStudentScope(db.Select("id, recruiter_id, title, region")).
			Where("id IN ?", ids).Find(&jobs)
		recruiterIDs := make([]int, 0, len(jobs))
		for _, j := range jobs {
			recruiterIDs = append(recruiterIDs, j.RecruiterID)
		}
		companies := loadRecruiterCompanies(db, recruiterIDs)
		for _, j := range jobs {
			result[j.ID] = favoriteTargetMeta{
				Title: j.Title, Region: j.Region, Company: companies[j.RecruiterID], Found: true,
			}
		}
	}
	return result
}

// loadRecruiterCompanies recruiter_id → company_name（职位卡「企业」一格）。
// 查不动按空串降级：企业名缺失不该让整页收藏 500。
func loadRecruiterCompanies(db *gorm.DB, ids []int) map[int]string {
	out := make(map[int]string, len(ids))
	if len(ids) == 0 {
		return out
	}
	var rows []model.RecruiterUser
	db.Select("id, company_name").Where("id IN ?", ids).Find(&rows)
	for _, r := range rows {
		out[r.ID] = r.CompanyName
	}
	return out
}

// loadQuestionTags question_id → 标签（按 sort_order、id 排序，供收藏面「题目」类型下钻）。
func (s *Service) loadQuestionTags(questionIDs []int) map[int][]FavoriteTagDTO {
	out := make(map[int][]FavoriteTagDTO, len(questionIDs))
	if len(questionIDs) == 0 {
		return out
	}
	var rows []struct {
		QuestionID int    `gorm:"column:question_id"`
		TagID      int    `gorm:"column:tag_id"`
		TagName    string `gorm:"column:tag_name"`
	}
	s.db.Table("question_tag_relation AS r").
		Joins("JOIN question_tag AS t ON t.id = r.tag_id").
		Select("r.question_id AS question_id, t.id AS tag_id, t.name AS tag_name").
		Where("r.question_id IN ?", questionIDs).
		Order("t.sort_order ASC, t.id ASC").
		Scan(&rows)
	for _, r := range rows {
		out[r.QuestionID] = append(out[r.QuestionID], FavoriteTagDTO{TagID: r.TagID, TagName: r.TagName})
	}
	return out
}

// Add 收藏（幂等：已收藏直接返回既有条目）。
// qScope 由入口装配（ADR-0062 决策 4）：只有题目支消费它，其余目标类型不读该参数。
func (s *Service) Add(userID int, targetType string, targetID int, qScope questionbank.QuestionReadScope) (*FavoriteDTO, error) {
	targetType = strings.TrimSpace(targetType)
	if targetID <= 0 {
		return nil, ErrFavTargetIDInvalid
	}
	if err := validateFavoriteTarget(s.db, targetType, targetID, qScope); err != nil {
		return nil, err
	}
	var existing model.Favorite
	if err := s.db.Where("user_id = ? AND target_type = ? AND target_id = ?", userID, targetType, targetID).
		Limit(1).Find(&existing).Error; err != nil {
		return nil, err
	}
	if existing.FavoriteID == 0 {
		existing = model.Favorite{
			UserID: userID, TargetType: targetType, TargetID: targetID, CreatedAt: clock.Now(),
		}
		if err := s.db.Create(&existing).Error; err != nil {
			return nil, err
		}
	}
	dto := favoriteToDTO(&existing)
	if meta, ok := favoriteTargetsMeta(s.db, targetType, []int{targetID})[targetID]; ok {
		// Add / List 两条路径共用同一 meta ⇒ course_id 同口径，零额外查询（#1089 Q2）。
		dto.Title, dto.Cover, dto.CourseID = meta.Title, meta.Cover, meta.CourseID
		dto.Company, dto.Region = meta.Company, meta.Region
	}
	dto.Tags = []FavoriteTagDTO{}
	if targetType == FavoriteTargetQuestion {
		if tags, ok := s.loadQuestionTags([]int{targetID})[targetID]; ok {
			dto.Tags = tags
		}
	}
	return &dto, nil
}

// Remove 取消收藏（仅本人；条目不存在报错）。
func (s *Service) Remove(userID int, favoriteID int64) error {
	res := s.db.Where("favorite_id = ? AND user_id = ?", favoriteID, userID).
		Delete(&model.Favorite{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrFavoriteNotFound
	}
	return nil
}

// favoriteTargetSubquery 收藏目标的归属分区子查询：course → course_id / question → id。
// 谓词由归属分区具名谓词给出（ADR-0056 §2）；credentialID 为 nil 时返回空串（调用方整支跳过，
// 不生成半截 SQL）。
func favoriteTargetSubquery(targetType string, credentialID *int) (string, []any) {
	clause, args := scope.EntityOwnedByClause("credential_id", credentialID)
	if clause == "" {
		return "", nil
	}
	table, column := "question", "id"
	if targetType == FavoriteTargetCourse {
		table, column = "course", "course_id"
	}
	return "SELECT " + column + " FROM " + table + " WHERE " + clause, args
}

// List 我的收藏列表（targetType 可选过滤；目标已删除的条目跳过）。
func (s *Service) List(userID int, targetType string, page, pageSize int, credentialID, tagID *int) (*FavoritePageResult, error) {
	return s.list(userID, targetType, page, pageSize, credentialID, tagID, scope.CategoryFilter{})
}

func filterFavoriteCategory(db, query *gorm.DB, category scope.CategoryFilter) *gorm.DB {
	courses := category.Apply(course.PublishedCategoryCourseScope(db.Model(&model.Course{})), "category_id").Select("course_id")
	chapters := db.Model(&model.Chapter{}).Select("chapter.chapter_id").
		Where("chapter.course_id IN (?)", courses).
		Where("EXISTS (SELECT 1 FROM chapter_content_slot s WHERE s.chapter_id = chapter.chapter_id AND s.slot = 'published')")
	questions := category.Apply(questionbank.QuestionPoolScope(db.Model(&model.Question{}), nil), "category_id").Select("id")
	predicate := "(favorite.target_type = ? AND favorite.target_id IN (?)) OR " +
		"(favorite.target_type = ? AND favorite.target_id IN (?)) OR " +
		"(favorite.target_type = ? AND favorite.target_id IN (?))"
	args := []any{FavoriteTargetCourse, courses, FavoriteTargetChapter, chapters, FavoriteTargetQuestion, questions}
	if !category.Narrowed() {
		topics := db.Model(&model.ForumTopic{}).Select("id")
		jobs := job.VisibleToStudentScope(db.Model(&model.JobPosting{})).Select("id")
		predicate += " OR (favorite.target_type = ? AND favorite.target_id IN (?)) OR " +
			"(favorite.target_type = ? AND favorite.target_id IN (?))"
		args = append(args, FavoriteTargetTopic, topics, FavoriteTargetJob, jobs)
	}
	return query.Where("("+predicate+")", args...)
}

func (s *Service) list(userID int, targetType string, page, pageSize int, credentialID, tagID *int, category scope.CategoryFilter) (*FavoritePageResult, error) {
	targetType = strings.TrimSpace(targetType)
	if tagID != nil && targetType != FavoriteTargetQuestion {
		return nil, ErrFavTagFilterRequiresQuestion
	}
	// 排序串必须带表前缀：题目标签下钻会给这条查询加 JOIN question_tag_relation，两张表都有
	// created_at ⇒ 裸名在 SQLite 上直接炸 "ambiguous column name"（PG 会解析到输出列，掩盖问题）。
	// 同形态血账见 practicemode 的 #1095。
	rows, total, page, pageSize, err := paging.QueryWithMax[model.Favorite](s.db, page, pageSize, 20, 100,
		"favorite.created_at DESC, favorite.favorite_id DESC",
		func(q *gorm.DB) *gorm.DB {
			q = q.Where("user_id = ?", userID)
			if targetType != "" {
				q = q.Where("target_type = ?", targetType)
			}
			if targetType == FavoriteTargetFeatured || targetType == "" {
				featuredIDs := featured.ChineseFeaturedScope(s.db.Model(&model.FeaturedContent{})).Where("status = 1").Select("content_id")
				if targetType == FavoriteTargetFeatured {
					q = q.Where("target_id IN (?)", featuredIDs)
				} else {
					q = q.Where("(target_type <> ? OR target_id IN (?))", FavoriteTargetFeatured, featuredIDs)
				}
			}
			// 收藏目标的证件分区是**归属分区**（ADR-0056 §2）：读目标自身的证件列，nil = 不分区、看全部。
			// 「混合类型」分支只过滤 course/question 两个分区，其余类型保持（既有语义）。
			if category.Explicit() {
				q = filterFavoriteCategory(s.db, q, category)
			} else if credentialID != nil && (targetType == FavoriteTargetCourse || targetType == FavoriteTargetQuestion) {
				sub, args := favoriteTargetSubquery(targetType, credentialID)
				q = q.Where("target_id IN ("+sub+")", args...)
			} else if credentialID != nil && targetType == "" {
				courseSub, courseArgs := favoriteTargetSubquery(FavoriteTargetCourse, credentialID)
				questionSub, questionArgs := favoriteTargetSubquery(FavoriteTargetQuestion, credentialID)
				q = q.Where("(target_type NOT IN (?, ?) OR (target_type = ? AND target_id IN ("+courseSub+")) OR (target_type = ? AND target_id IN ("+questionSub+")))",
					FavoriteTargetCourse, FavoriteTargetQuestion, FavoriteTargetCourse, courseArgs[0], FavoriteTargetQuestion, questionArgs[0])
			}
			// 题目内部按题库标签下钻一层（#2067）：关系表对 (question, tag) 唯一 ⇒ 不会重复行。
			if tagID != nil && targetType == FavoriteTargetQuestion {
				q = q.Joins("JOIN question_tag_relation ON question_tag_relation.question_id = favorite.target_id").
					Where("question_tag_relation.tag_id = ?", *tagID)
			}
			return q
		})
	if err != nil {
		return nil, err
	}
	items := make([]FavoriteDTO, 0, len(rows))
	if len(rows) > 0 {
		byType := make(map[string][]int)
		for _, r := range rows {
			byType[r.TargetType] = append(byType[r.TargetType], r.TargetID)
		}
		metas := make(map[string]map[int]favoriteTargetMeta, len(byType))
		for t, ids := range byType {
			metas[t] = favoriteTargetsMeta(s.db, t, ids)
		}
		// 题目条目的标签一次批量载入（下钻分组用）；其余类型不查这张关系表。
		var questionTags map[int][]FavoriteTagDTO
		if byType[FavoriteTargetQuestion] != nil {
			questionTags = s.loadQuestionTags(byType[FavoriteTargetQuestion])
		}
		for _, r := range rows {
			dto := favoriteToDTO(&r)
			if meta, ok := metas[r.TargetType][r.TargetID]; ok && meta.Found {
				dto.Title, dto.Cover, dto.CourseID = meta.Title, meta.Cover, meta.CourseID
				dto.Company, dto.Region = meta.Company, meta.Region
				dto.Tags = []FavoriteTagDTO{}
				if r.TargetType == FavoriteTargetQuestion {
					if tags, ok := questionTags[r.TargetID]; ok {
						dto.Tags = tags
					}
				}
				items = append(items, dto)
			}
		}
	}
	return &FavoritePageResult{
		Page: page, Pages: response.PageCount(total, pageSize),
		Total: total, Favorites: items,
	}, nil
}

// FavoriteCheckDTO 收藏状态查询结果。
type FavoriteCheckDTO struct {
	Favorited  bool  `json:"favorited"`
	FavoriteID int64 `json:"favorite_id"`
}

// Check 查询目标是否已收藏。
func (s *Service) Check(userID int, targetType string, targetID int) (*FavoriteCheckDTO, error) {
	targetType = strings.TrimSpace(targetType)
	if targetID <= 0 {
		return nil, ErrFavTargetIDInvalid
	}
	var row model.Favorite
	query := s.db.Where("user_id = ? AND target_type = ? AND target_id = ?", userID, targetType, targetID)
	if targetType == FavoriteTargetFeatured {
		featuredIDs := featured.ChineseFeaturedScope(s.db.Model(&model.FeaturedContent{})).Where("status = 1").Select("content_id")
		query = query.Where("target_id IN (?)", featuredIDs)
	}
	if err := query.Limit(1).Find(&row).Error; err != nil {
		return nil, err
	}
	return &FavoriteCheckDTO{Favorited: row.FavoriteID > 0, FavoriteID: row.FavoriteID}, nil
}

// favoriteToDTO 基础 DTO（不含快照）。
func favoriteToDTO(f *model.Favorite) FavoriteDTO {
	return FavoriteDTO{
		FavoriteID: f.FavoriteID,
		TargetType: f.TargetType,
		TargetID:   f.TargetID,
		CreatedAt:  timefmt.FormatISO(f.CreatedAt),
	}
}

var _ = time.Now
