// 已迁移模块：走 unwrappedRequest（拦截器解包信封，成功直接返回业务数据 Promise<T>，
// 业务失败抛错并统一 toast，调用方不再自检 res.code）
//
// 响应类型**不再手写**：唯一事实源是后端注解 → backend/docs/swagger.json →
// `cd backend && go run ./cmd/gen-apitypes`（ADR-0048 决策 1/3，issue #965 片七）。
// 本文件只留请求壳、端点装配与**名称适配**。
//
// 入参（query / body）类型**保留手写**并在此集中声明：ADR-0048 决策 3 明确入参不生成
// （swag 对 body 描述弱，本仓多处 body 是 map[string]any）。带 `Query` / `Payload` 后缀的
// interface 都是入参，不是响应形状，勿与下面的生成别名混用。
//
// 别名规则（片一统一口径）：旧名与生成形状确实对应时保留旧名（响应形状一律取生成类型）；
// 旧名对应错形状时删旧名、改出生成名（本片差异逐条记于片七字段级差异清单）。
import { unwrappedRequest } from './request'
import type { TrainingCategoryFilter } from './training'
import type { Eligibility } from './generated/course'
// 票 6（ADR-0060 决策 6）：本模块的分页端点在**出口处**把后端的键名（list / tutors / requests /
// items）消解成中立容器 Page<T>——页面因此不再需要知道「导师列表的键叫 tutors」。
import { toPage, type Page } from './page'
import type {
  AIConfigDTO,
  AdminAccountDTO,
  AdminAccountListDTO,
  AdminCapabilitiesDTO,
  AdminRoleDTO,
  AdminRoleListDTO,
  AdminCourseDetailDTO,
  AdminOverviewDTO,
  AdminStatisticsDTO,
  AuditLog,
  AuditLogPageResult,
  ChapterDTO,
  BatchApproveResult,
  BatchRejectResult,
  ChapterReviewQueueResult,
  ChapterReviewSnapshotDTO,
  CourseDTO,
  CoursePageResult,
  CourseSortNeighbors,
  CourseStatDTO,
  DeleteChapterResult,
  DeleteCourseResult,
  FeatureBindingDTO,
  GenerateContentResultDTO,
  GenTaskStatus,
  HrwaiUserCreatedDTO,
  HrwaiUserPageResult,
  HrwaiUserSummary,
  ProfileChangeRequestDTO,
  ProfileChangeRequestPageResult,
  RecruiterCreatedDTO,
  RecruiterListItem,
  RecruiterListResult,
  RecruiterPasswordResetResult,
  RecruiterUpdatedDTO,
  StatusResultDTO,
  TutorDTO,
  TutorDeletedDTO,
  TutorListDTO,
  TutorRegisterResultDTO,
  TutorRoleDTO,
  TutorRoleListDTO
} from './generated/admin'

export type {
  AIConfigDTO as AIConfig,
  AdminCourseDetailDTO as AdminCourseDetail,
  AdminOverviewDTO as AdminStatisticsOverview,
  AdminStatisticsDTO as AdminStatistics,
  AuditLog as AuditLogItem,
  ChapterDTO as AdminChapter,
  CourseDTO as AdminCourseItem,
  CoursePageResult as AdminCoursePageData,
  CourseStatDTO as AdminCourseStat,
  DeleteChapterResult as AdminChapterDeleteResult,
  DeleteCourseResult as AdminCourseDeleteResult,
  FeatureBindingDTO as FeatureBinding,
  GenTaskStatus as GenerateTask,
  HrwaiUserCreatedDTO as HrwaiUserCreated,
  HrwaiUserPageResult as HrwaiUserPageData,
  HrwaiUserSummary as HrwaiUser,
  ProfileChangeRequestDTO as ProfileChangeRequest,
  ProfileChangeRequestPageResult as ProfileReviewPageData,
  RecruiterCreatedDTO as AdminRecruiterCreated,
  RecruiterListItem as AdminRecruiter,
  RecruiterListResult as AdminRecruiterPageData,
  RecruiterPasswordResetResult as AdminRecruiterPasswordResetResult,
  RecruiterUpdatedDTO as AdminRecruiterUpdated,
  StatusResultDTO as AdminStatusResult,
  TutorDTO as AdminTutor,
  TutorDeletedDTO as AdminTutorDeleteResult,
  TutorListDTO as AdminTutorPageData,
  TutorRegisterResultDTO as AdminTutorCreated,
  TutorRoleDTO as AdminTutorRole,
  TutorRoleListDTO as AdminTutorRoleList
}

// ===== 入参（query / body）—— 不生成，ADR-0048 决策 3 =====

export interface AdminHrwaiUsersQuery {
  page?: number
  page_size?: number
  keyword?: string
}

export interface CreateHrwaiUserPayload {
  phone: string
  password: string
  account?: string
  username?: string
  email?: string
  company?: string
}

export interface UpdateHrwaiUserPayload {
  username: string
  email?: string
  company?: string
  status: number
}

export interface AdminTutorsQuery {
  page?: number
  page_size?: number
  keyword?: string
}

export interface AddTutorPayload {
  username: string
  password: string
  name: string
}

export interface GenerateContentPayload {
  course_id?: number
  chapter_ids?: number[]
}

export interface ProfileReviewsQuery {
  status?: string
  page?: number
  page_size?: number
}

export interface AuditLogsQuery {
  page?: number
  page_size?: number
  actor_id?: number
  role?: string
  keyword?: string
}

export type AIReasoningEffort = AIConfigDTO['reasoning_effort']

export interface CreateAIConfigPayload {
  name: string
  api_key: string
  base_url: string
  model: string
  description?: string
  reasoning_effort?: AIReasoningEffort
  /** null / 省略 = 用服务商默认 */
  temperature?: number | null
}

export interface UpdateAIConfigPayload {
  name: string
  api_key?: string // 留空表示不修改
  base_url: string
  model: string
  description?: string
  reasoning_effort?: AIReasoningEffort
  /**
   * 三态，后果不同：
   *   省略键 → 不改；给数 → 设值；给 null → 清空回服务商默认。
   * 想「清空」必须显式传 null，写成 undefined 会被当成「不改」。
   */
  temperature?: number | null
  is_active?: boolean
}

export interface AdminCoursesQuery {
  page?: number
  page_size?: number
  keyword?: string
  credential_id?: number
  specialty_id?: number
  level_id?: number
  category_id?: TrainingCategoryFilter
  status?: number
  filter?: 'hot' | 'featured' | 'all'
}

export interface CoursePayload {
  category_id?: number
  name?: string
  description?: string
  cover_image?: string
  duration?: number
  status?: number
  // ===== 培训目录扩展（LH-27/28，字段与后端 applyCourseTrainingFields 对齐）=====
  credential_id?: number | null
  specialty_id?: number | null
  level_id?: number | null
  theory_hours?: number
  practice_hours?: number
  prerequisite_course_ids?: number[]
  certificate_template_id?: number | null
  sort_order?: number
  is_hot?: boolean
  is_featured?: boolean
  // 积分兑换价（#2447）：≥1 的整数为定价；null = 清空（免费）；未携带 = 保留现状。
  points_price?: number | null
  // 课程主类型（#2760）：video | illustrated。创建必填；编辑未携带 = 保留原值。
  // 内容级互斥：一门课的章节内容必须与它同质（后端两张写面都拦）。
  course_type?: CourseType
}

// CourseType 课程主类型的两个取值（#2760）。
// 与后端 model.CourseTypeVideo / model.CourseTypeIllustrated 逐字一致。
export type CourseType = 'video' | 'illustrated'

export interface ChapterPayload {
  title: string
  content?: string
  content_type?: string
  file_url?: string
  description?: string
  duration?: number
  order_num?: number
}

export interface AdminRecruitersQuery {
  page?: number
  page_size?: number
  keyword?: string
}

export interface AddRecruiterPayload {
  username: string
  password: string
  company_name: string
  credit_code: string
  business_scope: string
  contact_name: string
  contact_phone: string
  contact_email: string
  wechat?: string
}

/** 角色写面入参（#1621）：能力键由页面按资源域勾选后原样提交，后端按 authz 能力表收口。 */
export interface AdminRolePayload {
  name: string
  remark?: string
  capabilities: string[]
}

/** 讲师角色入参（#2599 E7）：能力键只收讲师侧 7 键。 */
export interface AdminTutorRolePayload {
  name: string
  remark?: string
  capabilities: string[]
}

/** 管理员账号写面入参（#1632）：role_id 省略或 0 = 先建号、后挂角色（未授权即什么都看不到）。 */
export interface AdminAccountPayload {
  username: string
  name: string
  password: string
  role_id?: number
}

export const adminApi = {
  /**
   * 当前管理员的**有效能力集**（#1618 段1）。
   *
   * 管理端权限由超管按角色分配，静态能力表对 admin 有意为空 —— 守卫与侧栏的运行时判据取自这里。
   * 只要求「是管理员」即可读（不要求 admin.access）：前端要靠它才能判断自己能不能进管理端。
   */
  fetchMyCapabilities() {
    return unwrappedRequest.get<AdminCapabilitiesDTO>('/admin/me/capabilities')
  },

  // ===== 授权管理（#1621 段4）：角色 CRUD + 管理员挂角色 =====
  // 后端把「受保护角色不可改不可删」「最后一个超管不可降级」做成 409；本层不吞错，
  // 由 client 拦截器统一 toast 出后端文案，页面因此只需处理成功路径。
  listAdminRoles() {
    return unwrappedRequest.get<AdminRoleListDTO>('/admin/roles')
  },

  createAdminRole(data: AdminRolePayload) {
    return unwrappedRequest.post<AdminRoleDTO>('/admin/roles', data)
  },

  updateAdminRole(roleId: number, data: AdminRolePayload) {
    return unwrappedRequest.put<AdminRoleDTO>(`/admin/roles/${roleId}`, data)
  },

  deleteAdminRole(roleId: number) {
    return unwrappedRequest.delete<null>(`/admin/roles/${roleId}`)
  },

  listAdminAccounts() {
    return unwrappedRequest.get<AdminAccountListDTO>('/admin/accounts')
  },

  /** 新建管理员（#1632）：口令由后端按 6-20 位规则校验后 bcrypt 落库。 */
  createAdminAccount(data: AdminAccountPayload) {
    return unwrappedRequest.post<AdminAccountDTO>('/admin/accounts', data)
  },

  /**
   * 删除管理员（#1632）。
   *
   * 后端会拒三种：删自己、删最后一个超管（409），账号不存在（404）——**前端不预判**
   * （预判要在前端重算一遍服务端不变式），由拦截器把后端文案 toast 给操作者。
   */
  deleteAdminAccount(adminId: number) {
    return unwrappedRequest.delete<null>(`/admin/accounts/${adminId}`)
  },

  assignAdminRole(adminId: number, roleId: number) {
    return unwrappedRequest.put<AdminAccountDTO>(`/admin/accounts/${adminId}/role`, { role_id: roleId })
  },

  /**
   * 代重置管理员口令（#1640）。
   *
   * 后端走与学员/讲师/招聘者**同一条**口令写面动作：6-20 位规则 → bcrypt 落库 → 全会话吊销
   * （该账号旧 refresh 链当场失效）。响应不回显口令。
   */
  resetAdminPassword(adminId: number, password: string) {
    return unwrappedRequest.put<null>(`/admin/accounts/${adminId}/password`, { password })
  },

  // ===== HRWAI 用户管理(统一) =====
  /** 列表（后端行键 = `list`）。 */
  async getHrwaiUsers(params: AdminHrwaiUsersQuery): Promise<Page<HrwaiUserSummary>> {
    const res = await unwrappedRequest.get<HrwaiUserPageResult>('/admin/hrwai-users', { params })
    return toPage(res?.list, res?.total)
  },

  createHrwaiUser(data: CreateHrwaiUserPayload) {
    return unwrappedRequest.post<HrwaiUserCreatedDTO>('/admin/hrwai-users', data)
  },

  updateHrwaiUser(id: number, data: UpdateHrwaiUserPayload) {
    return unwrappedRequest.put<null>(`/admin/hrwai-users/${id}`, data)
  },

  resetHrwaiUserPassword(id: number, password: string) {
    return unwrappedRequest.put<null>(`/admin/hrwai-users/${id}/password`, { password })
  },

  toggleHrwaiUserStatus(id: number) {
    return unwrappedRequest.put<StatusResultDTO>(`/admin/hrwai-users/${id}/status`)
  },

  deleteHrwaiUser(id: number) {
    return unwrappedRequest.delete<null>(`/admin/hrwai-users/${id}`)
  },

  // ===== 导师管理 =====
  /** 列表（后端行键 = `tutors`）。 */
  async getTutors(params: AdminTutorsQuery): Promise<Page<TutorDTO>> {
    const res = await unwrappedRequest.get<TutorListDTO>('/admin/tutors', { params })
    return toPage(res?.tutors, res?.total)
  },

  addTutor(data: AddTutorPayload) {
    return unwrappedRequest.post<TutorRegisterResultDTO>('/admin/tutor', data)
  },

  deleteTutor(id: number) {
    return unwrappedRequest.delete<TutorDeletedDTO>(`/admin/tutor/${id}`)
  },

  resetTutorPassword(id: number, password: string) {
    return unwrappedRequest.put<null>(`/admin/tutor/${id}/password`, { password })
  },

  toggleTutorStatus(id: number) {
    return unwrappedRequest.put<StatusResultDTO>(`/admin/tutor/${id}/status`)
  },

  // ===== 讲师角色链（#2599 E7）=====
  //
  // 为什么与「管理角色」分成两组接口而不是共用一个：两边的能力键收口面不同
  // （讲师角色只收讲师侧 7 键，管理员侧键一律 400），共用一组会把这个差异藏进入参校验里。
  /** 讲师角色列表（含每个角色的能力键）。 */
  listTutorRoles() {
    return unwrappedRequest.get<TutorRoleListDTO>('/admin/tutor-roles')
  },

  /** 新建讲师角色；能力键必须是讲师侧键，管理员侧键会被 400 拒。 */
  createTutorRole(data: AdminTutorRolePayload) {
    return unwrappedRequest.post<TutorRoleDTO>('/admin/tutor-roles', data)
  },

  /** 改讲师角色名 / 备注 / 能力集；受保护的全权讲师一律 409。 */
  updateTutorRole(roleId: number, data: AdminTutorRolePayload) {
    return unwrappedRequest.put<TutorRoleDTO>(`/admin/tutor-roles/${roleId}`, data)
  },

  /** 删讲师角色；受保护角色或仍被讲师挂着的角色 409。 */
  deleteTutorRole(roleId: number) {
    return unwrappedRequest.delete<null>(`/admin/tutor-roles/${roleId}`)
  },

  /** 给讲师挂角色 / 换角色；roleId = 0 表示摘掉角色（未授权）。 */
  assignTutorRole(tutorId: number, roleId: number) {
    return unwrappedRequest.put<TutorDTO>(`/admin/tutor/${tutorId}/role`, { role_id: roleId })
  },

  // ===== 讲师课程分配（#2597 D4）=====
  /** 查某讲师已分配的课程（抽屉「已分配」标识的数据源）。 */
  getTutorCourses(tutorId: number) {
    return unwrappedRequest.get<AdminTutorCourseAssignmentList>(`/admin/tutor/${tutorId}/courses`)
  },

  /** 批量代分配（来源记 admin，重复分配幂等）。 */
  assignTutorCourses(tutorId: number, courseIds: number[]) {
    return unwrappedRequest.post<AdminTutorCourseAssignResult>(`/admin/tutor/${tutorId}/courses`, {
      course_ids: courseIds
    })
  },

  /** 批量移除（不回溯：章节作者归属与在审内容不受影响）。 */
  removeTutorCourses(tutorId: number, courseIds: number[]) {
    return unwrappedRequest.delete<AdminTutorCourseAssignResult>(`/admin/tutor/${tutorId}/courses`, {
      data: { course_ids: courseIds }
    })
  },
  // ===== 企业招聘者管理（#416） =====
  /** 列表（后端行键 = `items`）。 */
  async getRecruiters(params: AdminRecruitersQuery): Promise<Page<RecruiterListItem>> {
    const res = await unwrappedRequest.get<RecruiterListResult>('/admin/recruiters', { params })
    return toPage(res?.items, res?.total)
  },

  addRecruiter(data: AddRecruiterPayload) {
    return unwrappedRequest.post<RecruiterCreatedDTO>('/admin/recruiters', data)
  },

  toggleRecruiterStatus(id: number) {
    return unwrappedRequest.put<StatusResultDTO>(`/admin/recruiters/${id}/status`)
  },

  // #417：编辑企业信息与重置密码（响应与错误信息不回显口令字段）
  editRecruiter(id: number, data: Partial<AddRecruiterPayload>) {
    return unwrappedRequest.put<RecruiterUpdatedDTO>(`/admin/recruiters/${id}`, data)
  },

  resetRecruiterPassword(id: number, password: string) {
    return unwrappedRequest.put<RecruiterPasswordResetResult>(`/admin/recruiters/${id}/password`, { password })
  },

  getStatistics() {
    return unwrappedRequest.get<AdminStatisticsDTO>('/admin/statistics')
  },

  generateContent(data: GenerateContentPayload) {
    return unwrappedRequest.post<GenerateContentResultDTO>('/admin/course/generate-content', data)
  },

  getGenerateStatus(taskId: string) {
    return unwrappedRequest.get<GenTaskStatus>(`/admin/course/generate-content/${taskId}`)
  },

  async getCourses(params: AdminCoursesQuery): Promise<Page<CourseDTO> & Pick<CoursePageResult, 'facets'>> {
    const res = await unwrappedRequest.get<CoursePageResult>('/admin/courses', { params })
    return { ...toPage(res?.courses, res?.total), facets: res?.facets }
  },

  getCourseSortNeighbors(id: number) {
    return unwrappedRequest.get<CourseSortNeighbors>(`/admin/course/${id}/sort-neighbors`)
  },

  getCourseDetail(id: number) {
    return unwrappedRequest.get<AdminCourseDetailDTO>(`/admin/course/${id}`)
  },

  createCourse(data: CoursePayload) {
    return unwrappedRequest.post<CourseDTO>('/admin/course', data)
  },

  setPublicVisibility(id: number, visible: boolean) {
    return unwrappedRequest.put<Eligibility>(`/admin/course/${id}/public-visibility`, { visible })
  },

  updateCourse(id: number, data: CoursePayload) {
    return unwrappedRequest.put<CourseDTO>(`/admin/course/${id}`, data)
  },
  /** 交换课程排序（同一方向+等级组内）：PUT /api/admin/course/:id/sort */
  swapCourse(id: number, swapWith: number) {
    return unwrappedRequest.put<null>(`/admin/course/${id}/sort`, { swap_with: swapWith })
  },

  deleteCourse(id: number) {
    return unwrappedRequest.delete<DeleteCourseResult>(`/admin/course/${id}`)
  },

  createChapter(courseId: number, data: ChapterPayload) {
    return unwrappedRequest.post<ChapterDTO>(`/admin/course/${courseId}/chapter`, data)
  },

  updateChapter(chapterId: number, data: ChapterPayload) {
    return unwrappedRequest.put<ChapterDTO>(`/admin/chapter/${chapterId}`, data)
  },
  // #2498 C4：过审＝在审快照原子切换到已发布槽；无在审版本 409。
  approveChapterReview(chapterId: number) {
    return unwrappedRequest.post<ChapterDTO>(`/admin/chapter/${chapterId}/approve-review`)
  },
  // #2498 C1/C4：驳回＝弃快照回草稿并记理由（理由必填）。
  rejectChapterReview(chapterId: number, reason: string) {
    return unwrappedRequest.post<ChapterDTO>(`/admin/chapter/${chapterId}/reject-review`, { reason })
  },

  // ===== 章节审核队列（#2499 C9）=====

  /** 待审章节队列：按提交时间升序（先进先审）；出口即 Page（ADR-0060 决策 6） */
  async listPendingChapterReviews(params: { page?: number; page_size?: number } = {}) {
    const res = await unwrappedRequest.get<ChapterReviewQueueResult>('/admin/chapter-reviews/pending', { params })
    return toPage(res.items, res.total)
  },

  /** 在审快照详情（正文 + 冻结文件清单，不是 working 草稿） */
  getChapterReviewSnapshot(chapterId: number) {
    return unwrappedRequest.get<ChapterReviewSnapshotDTO>(`/admin/chapter-reviews/${chapterId}/snapshot`)
  },

  /** 批量过审：逐章独立事务，失败明细逐条返回 */
  batchApproveChapterReviews(chapterIds: number[]) {
    return unwrappedRequest.post<BatchApproveResult>('/admin/chapter-reviews/batch-approve', {
      chapter_ids: chapterIds
    })
  },

  /** 批量驳回：统一理由，逐章独立事务 + 逐章站内信 */
  batchRejectChapterReviews(chapterIds: number[], reason: string) {
    return unwrappedRequest.post<BatchRejectResult>('/admin/chapter-reviews/batch-reject', {
      chapter_ids: chapterIds,
      reason
    })
  },

  deleteChapter(chapterId: number) {
    return unwrappedRequest.delete<DeleteChapterResult>(`/admin/chapter/${chapterId}`)
  },

  // ===== AI 多配置 =====

  listAIConfigs() {
    return unwrappedRequest.get<AIConfigDTO[]>('/admin/ai-configs')
  },

  createAIConfig(data: CreateAIConfigPayload) {
    return unwrappedRequest.post<null>('/admin/ai-configs', data)
  },

  updateAIConfig(id: number, data: UpdateAIConfigPayload) {
    return unwrappedRequest.put<null>(`/admin/ai-configs/${id}`, data)
  },

  deleteAIConfig(id: number) {
    return unwrappedRequest.delete<null>(`/admin/ai-configs/${id}`)
  },

  testAIConfig(id: number, structured = false) {
    return unwrappedRequest.post<null>(`/admin/ai-configs/${id}/test`, undefined, structured ? { params: { structured } } : undefined)
  },

  // ===== 功能绑定 =====

  listFeatureBindings() {
    return unwrappedRequest.get<FeatureBindingDTO[]>('/admin/ai-feature-bindings')
  },

  setFeatureBinding(featureKey: string, configId: number) {
    return unwrappedRequest.put<null>(`/admin/ai-feature-bindings/${featureKey}`, { config_id: configId })
  },

  // 解除多绑定功能的单个配置绑定
  unbindFeatureConfig(featureKey: string, configId: number) {
    return unwrappedRequest.delete<null>(`/admin/ai-feature-bindings/${featureKey}/configs/${configId}`)
  },

  // ===== 资料审核 =====
  // 该组端点仅资料审核页使用

  /** 列表（后端行键 = `requests`）。 */
  async listProfileReviews(params: ProfileReviewsQuery): Promise<Page<ProfileChangeRequestDTO>> {
    const res = await unwrappedRequest.get<ProfileChangeRequestPageResult>('/admin/profile-reviews', { params })
    return toPage(res?.requests, res?.total)
  },

  approveProfileReview(id: number) {
    return unwrappedRequest.post<ProfileChangeRequestDTO>(`/admin/profile-reviews/${id}/approve`)
  },

  rejectProfileReview(id: number, reason: string) {
    return unwrappedRequest.post<ProfileChangeRequestDTO>(`/admin/profile-reviews/${id}/reject`, { reason })
  },

  // ===== 审计日志 =====

  /** 列表（后端行键 = `items`，生成物标注可为 null）。 */
  async listAuditLogs(params: AuditLogsQuery): Promise<Page<AuditLog>> {
    const res = await unwrappedRequest.get<AuditLogPageResult>('/admin/audit-logs', { params })
    return toPage(res?.items, res?.total)
  }
}

/** 讲师课程分配（#2597 D4）：抽屉的「已分配」数据源 */
export interface AdminTutorCourseAssignment {
  course_id: number
  course_name: string
  /** self = 讲师自助认领；admin = 管理员代分配 */
  source: 'self' | 'admin'
  created_at: string
}

export interface AdminTutorCourseAssignmentList {
  course_ids: number[]
  items: AdminTutorCourseAssignment[]
}

/** 批量分配 / 移除结果：applied = 本次真改动的行数，skipped = 已是目标状态的行数 */
export interface AdminTutorCourseAssignResult {
  applied: number
  skipped: number
}
