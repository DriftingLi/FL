package course

import (
	"gorm.io/gorm"

	"forklift-training/internal/model"
	"forklift-training/internal/publicscope"
	"forklift-training/internal/scope"
	"forklift-training/internal/textx"
	"forklift-training/pkg/paging"
	"forklift-training/pkg/response"
)

// ===== 课程列表 module：学员/管理/导师三路径共享实现 =====
//
// interface：CourseListOptions（列表差异点）+ ListCourses（唯一实现）。
// implementation 内部吸收挂载不变式、分页归一化与三类回填的批量查询（去 N+1）。

// CourseListOptions 列表差异点：学员端仅已挂载+上架并附证书名；
// 管理端全量可搜索；导师端与学员端同口径并附学习学员数（ADR-0012 §2 导师可见性口径）。
// Filter：hot|featured|all（缺省 all），映射 is_hot / is_featured 双 bool（可叠加，见 Spec #326 Q9-Q12）。
type CourseListOptions struct {
	OnlyMounted                 bool
	Keyword                     string
	SpecialtyID                 *int
	LevelID                     *int
	CredentialID                *int
	CategoryFilter              scope.CategoryFilter
	Filter                      string
	Status                      *int16
	WithStudentCount            bool
	WithPublicState             bool
	LegacyIncludesUncategorized bool
	DefaultPageSize             int
	// Paid 免费/付费筛选（#2071）：nil = 不过滤；true = 付费（积分价 > 0）；false = 免费（积分价为空或 0）。
	// 判据是积分兑换价 points_price，**不是**现金价。
	Paid *bool
}

// ListCourses 课程列表共享实现（分页归一化、章节数/前置课程/学员数批量回填、信封组装只此一份）。
// 查询失败上抛（ADR-0056 §1），由 api 层渲染 500 信封。
func ListCourses(db *gorm.DB, page, pageSize int, opts CourseListOptions) (CoursePageResult, error) {
	courses, total, page, pageSize, err := paging.Query[model.Course](db, page, pageSize, opts.DefaultPageSize, "sort_order ASC, created_at DESC, course_id DESC", func(q *gorm.DB) *gorm.DB {
		if opts.OnlyMounted {
			if opts.LegacyIncludesUncategorized && opts.CategoryFilter.Legacy() {
				q = q.Where("course.status = ?", 1)
			} else {
				q = PublishedCategoryCourseScope(q)
			}
		}
		if opts.Keyword != "" {
			// 名称 ∪ 简介，两侧 LOWER + 显式 ESCAPE（#3289）：元字符按字面匹配，
			// 且 SQLite 没有 ILIKE。与公开网校读面（public_school.go）同一口径。
			pattern := textx.LikePattern(opts.Keyword)
			q = q.Where("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(description) LIKE ? ESCAPE '\\')", pattern, pattern)
		}
		if opts.Status != nil {
			q = q.Where("course.status = ?", *opts.Status)
		}
		if opts.SpecialtyID != nil {
			q = q.Where("specialty_id = ?", *opts.SpecialtyID)
		}
		if opts.LevelID != nil {
			q = q.Where("level_id = ?", *opts.LevelID)
		}
		q = scope.EntityOwnedBy(q, "credential_id", opts.CredentialID)
		if opts.CategoryFilter.Legacy() {
			q = publicscope.LegacyCategoryFilter(q, publicscope.CourseCategoryColumn)
		} else {
			q = opts.CategoryFilter.Apply(q, "course.category_id")
		}
		if opts.Paid != nil {
			// 付费 = points_price > 0，免费 = 其余。列注释写「NULL/0 = 免费直学」，而 000002 的内联 CHECK
			// （IS NULL OR > 0）又排除 0 —— 两处不一致，且 ADD COLUMN IF NOT EXISTS 在列已存在的库上整句
			// no-op（CHECK 根本不会生效）⇒ 按「≤ 0 也算免费」写，两种库上两档并集都等于全集（#2071）。
			if *opts.Paid {
				q = q.Where("points_price IS NOT NULL AND points_price > 0")
			} else {
				q = q.Where("points_price IS NULL OR points_price <= 0")
			}
		}
		return filterCourseHighlights(q, opts.Filter)
	})
	if err != nil {
		return CoursePageResult{}, err
	}

	ids := make([]int, 0, len(courses))
	for i := range courses {
		ids = append(ids, courses[i].CourseID)
	}

	// 证书模板数量少，一次加载映射（学员端/导师端路径附带证书名，避免逐课程 N+1）
	var certNameByID map[int]string
	if opts.OnlyMounted && len(courses) > 0 {
		var certs []model.CertificateTemplate
		db.Find(&certs)
		certNameByID = make(map[int]string, len(certs))
		for i := range certs {
			certNameByID[certs[i].ID] = certs[i].Name
		}
	}

	// 批量回填：章节数 / 前置课程 / 学习学员数各一次查询
	chapterCountByCourse := BatchChapterCounts(db, ids)
	prereqByCourse := BatchPrereqIDs(db, ids)
	var studentCountByCourse map[int]int64
	if opts.WithStudentCount && len(courses) > 0 {
		studentCountByCourse = BatchStudentCounts(db, ids)
	}

	items := make([]CourseDTO, 0, len(courses))
	for i := range courses {
		item := CourseToDTO(&courses[i])
		count := chapterCountByCourse[courses[i].CourseID]
		item.ChapterCount = &count
		ids := prereqByCourse[courses[i].CourseID]
		if ids == nil {
			ids = []int{}
		}
		item.PrerequisiteCourseIDs = &ids
		if opts.WithStudentCount {
			n := studentCountByCourse[courses[i].CourseID]
			item.StudentCount = &n
		}
		if opts.OnlyMounted {
			if id := courses[i].CertificateTemplateID; id != nil {
				item.CertificateName = certNameByID[*id]
			}
		}
		items = append(items, item)
	}
	if opts.WithPublicState {
		if err := FillCoursePublicStates(db, items); err != nil {
			return CoursePageResult{}, err
		}
	}
	return CoursePageResult{
		Courses: items,
		Page:    page,
		Pages:   response.PageCount(total, pageSize),
		Total:   total,
	}, nil
}

func filterCourseHighlights(q *gorm.DB, filter string) *gorm.DB {
	switch filter {
	case "hot":
		return q.Where("course.is_hot = ?", true)
	case "featured":
		return q.Where("course.is_featured = ?", true)
	default:
		return q
	}
}

// 批量回填已收敛到 batch_backfill.go（批量回填 module，课程列表/学员档案/学习记录共享）。
