// 契约测试（ADR-0048 片七 #965）：admin / featured 管理端端点的**顶层 key 断言**。
//
// 背景：本片为 50 个此前不在 swagger 的端点补了注解，并把响应体定型为 service / api DTO。
// 注解里 `data=` 指认的类型与 handler 实际返回是否一致，swag 侧看不出来（它只校验类型存在），
// 故这里走真实路由 + httptest，把信封 data 的**顶层 key 集合**钉在注解产物上
// （片一先例：internal/api/*_contract_test.go；DTO 字节级保形另见 internal/core 的 shape-lock）。
//
// 覆盖：用户 / 导师 / 招聘者 / 统计 / 课程 / 章节 / AI 配置与功能绑定 / 资料审核 / 审计 /
// 精选内容管理端 / 导出路由。
//
// 有意不覆盖（附理由，均已由注解 + swagger 新鲜度锁覆盖）：
//   - POST /admin/course/generate-content 与 GET .../{task_id}：创建端点会拉起后台 goroutine
//     调 AI provider，单测里没有可用的 provider（跑起来只会靠 goroutine 超时收场，断言不稳定）；
//   - POST /admin/ai-configs/{id}/test：需要外部 AI 连通，成功路径无法离线断言。
package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/valuation"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/clock"
	"forklift-training/internal/config"
	"forklift-training/internal/core"
	"forklift-training/internal/model"
	"forklift-training/internal/security"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// newAdminContractDeps 构建装配根（含 JWT + 能力位的真实路由依赖），返回 admin token。
func newAdminContractDeps(t *testing.T) (*Deps, *gorm.DB, string) {
	t.Helper()
	return newAdminContractDepsOn(t, testutil.NewMemoryDB(t))
}

// newAdminContractDepsOn 与 newAdminContractDeps 相同，但由调用方提供库连接：
// 会拉起后台 goroutine 写库的端点（如 docx 上传即转）必须用 testutil.NewFileDB，
// 因为 :memory: 每条连接一个独立库，goroutine 拿到的连接上看不到建好的表。
func newAdminContractDepsOn(t *testing.T, db *gorm.DB) (*Deps, *gorm.DB, string) {
	t.Helper()
	testutil.SetTestGinMode()

	adminPwd, _ := core.HashPassword("admin123")
	admin := testutil.SeedAdmin(t, db, "admin1", adminPwd)

	cfg := &config.Config{
		JWTSecretKey:          "contract-test-secret",
		JWTExpiresHours:       2,
		JWTRefreshExpiresDays: 7,
		AuthCookie:            config.AuthCookieConfig{Name: "hrwai_token", Domain: "example.com", Secure: false},
		RecruiterCookie:       config.RecruiterCookieConfig{Name: "recruiter_token", Domain: "", Secure: false},
	}
	// 用真实本地存储装配（不是 newContractDeps 的 nil）：章节/课程删除与图片上传会走 filestore.FileStore，
	// nil storage 只会在那些路径上 panic（片七契约测试要覆盖它们）。
	deps := NewDeps(cfg, db, storage.NewLocalStorage(t.TempDir()), zap.NewNop(), stubExportStore{})

	sess := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{
		Name: cfg.AuthCookie.Name, Domain: cfg.AuthCookie.Domain, Secure: cfg.AuthCookie.Secure,
	})
	token, err := sess.Issue(admin.AdminID, admin.Username, "admin")
	if err != nil {
		t.Fatalf("签发 admin token 失败: %v", err)
	}
	return deps, db, token
}

// newAdminContractEnv 装配真实路由（含 JWT + 能力位中间件），返回 admin token。
func newAdminContractEnv(t *testing.T) (*gin.Engine, *gorm.DB, string) {
	t.Helper()
	deps, db, token := newAdminContractDeps(t)
	return NewRouter(deps), db, token
}

// newAdminContractEnvOn 同 newAdminContractEnv，库连接由调用方给出（并发写场景传文件库）。
func newAdminContractEnvOn(t *testing.T, db *gorm.DB) (*gin.Engine, *gorm.DB, string) {
	t.Helper()
	deps, db, token := newAdminContractDepsOn(t, db)
	return NewRouter(deps), db, token
}

// stubExportStore ExportStore 的测试替身：估值记录取数在单测里没有 pgx adapter
// （newContractDeps 传 nil），给一条空结果即可让 /admin/export/evaluations 走通 CSV 分支。
type stubExportStore struct{}

func (stubExportStore) ListEvaluationExports(context.Context) ([]valuation.EvaluationExportRow, error) {
	return nil, nil
}

// adminData 解出信封 data 原始 JSON，并断言状态码。
func adminData(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int) json.RawMessage {
	t.Helper()
	if rec.Code != wantStatus {
		t.Fatalf("期望 HTTP %d, got %d body=%s", wantStatus, rec.Code, rec.Body.String())
	}
	var env struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("解析响应信封失败: %v body=%s", err, rec.Body.String())
	}
	return env.Data
}

// adminObject 要求 data 是 JSON 对象，返回其顶层 key → 原始 JSON。
func adminObject(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int) map[string]json.RawMessage {
	t.Helper()
	raw := adminData(t, rec, wantStatus)
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("data 不是 JSON 对象: %v raw=%s", err, string(raw))
	}
	return obj
}

// assertDataNull 断言 data 为 null（NoData 登记的端点：注解保持 response.R 无 data=）。
func assertDataNull(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int) {
	t.Helper()
	if got := strings.TrimSpace(string(adminData(t, rec, wantStatus))); got != "null" {
		t.Fatalf("期望 data 为 null（NoData 端点）, got %s", got)
	}
}

func adminKeysOf(obj map[string]json.RawMessage) []string {
	keys := make([]string, 0, len(obj))
	for k := range obj {
		keys = append(keys, k)
	}
	return keys
}

// assertKeysExact 断言 data 顶层 key 集合**恰好**等于 want（多一个少一个都红）。
func assertKeysExact(t *testing.T, obj map[string]json.RawMessage, want ...string) {
	t.Helper()
	if len(obj) != len(want) {
		t.Fatalf("data 顶层 key 数 = %d, 期望 %d：got=%v want=%v", len(obj), len(want), adminKeysOf(obj), want)
	}
	for _, k := range want {
		if _, ok := obj[k]; !ok {
			t.Fatalf("data 缺 key %q：got=%v want=%v", k, adminKeysOf(obj), want)
		}
	}
}

// assertHasKeys 断言 data 顶层包含 want（用于含 omitempty 可选字段的富 DTO：
// 可选键是否出现取决于填充路径，硬钉全集会把「合法缺省」判红）。
func assertHasKeys(t *testing.T, obj map[string]json.RawMessage, want ...string) {
	t.Helper()
	var missing []string
	for _, k := range want {
		if _, ok := obj[k]; !ok {
			missing = append(missing, k)
		}
	}
	if len(missing) > 0 {
		t.Fatalf("data 缺 key %v：got=%v", missing, adminKeysOf(obj))
	}
}

// seedAdminContractStudent 直接落一行 hrwai_users（uid 显式给定，取值不参与任何断言）。
// 历史原因：`testutil.SeedStudent` 的 uid 取自进程级递增计数器，而 auth_me 契约测试把首个 uid
// 硬编码成 ...001 内联快照，本文件按文件名排在它之前，先 seed 会把那个快照串掉（CI 上真红过一次）。
// 该快照已在 #1356 的修复里改成「回读种下的那一行」⇒ 这层顺序依赖不再存在；这里保留显式 uid
// 只因为它让本文件的夹具与计数器彻底无关，不必再依赖运行顺序。
func seedAdminContractStudent(t *testing.T, db *gorm.DB, username string) *model.HrwaiUser {
	t.Helper()
	u := &model.HrwaiUser{
		UID:       1000000000000000123,
		Account:   "acct_" + username,
		Username:  username,
		Password:  "hash123",
		Phone:     "test_" + username,
		Status:    1,
		CreatedAt: testutil.Now(),
	}
	if err := db.Create(u).Error; err != nil {
		t.Fatalf("插入测试学员失败: %v", err)
	}
	return u
}

func jsonInt(t *testing.T, raw json.RawMessage) int {
	t.Helper()
	var v int
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("期望整数, got %s", string(raw))
	}
	return v
}

// TestAdminContract_UsersTutorsRecruiters 用户 / 导师 / 招聘者三组管理端点。
func TestAdminContract_UsersTutorsRecruiters(t *testing.T) {
	t.Parallel()
	r, _, token := newAdminContractEnv(t)

	// ===== HRWAI 用户 =====
	rec := doWithToken(t, r, token, http.MethodGet, "/api/admin/hrwai-users", nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "list", "page", "page_size", "total")

	rec = doWithToken(t, r, token, http.MethodPost, "/api/admin/hrwai-users",
		map[string]any{"phone": "13800000001", "password": "pass1234"})
	created := adminObject(t, rec, http.StatusCreated)
	assertKeysExact(t, created, "account", "id", "phone", "uid", "username")
	userID := jsonInt(t, created["id"])

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/hrwai-users/%d/status", userID), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "status")

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/hrwai-users/%d", userID),
		map[string]any{"username": "改名后", "email": "u@example.com", "company": "单位", "status": 1})
	assertDataNull(t, rec, http.StatusOK)

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/hrwai-users/%d/password", userID),
		map[string]any{"password": "newpass123"})
	assertDataNull(t, rec, http.StatusOK)

	rec = doWithToken(t, r, token, http.MethodDelete, fmt.Sprintf("/api/admin/hrwai-users/%d", userID), nil)
	assertDataNull(t, rec, http.StatusOK)

	// ===== 导师 =====
	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/tutors", nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "page", "total", "tutors")

	rec = doWithToken(t, r, token, http.MethodPost, "/api/admin/tutor",
		map[string]any{"username": "tutor1", "password": "pass1234", "name": "张导师"})
	tutor := adminObject(t, rec, http.StatusCreated)
	assertKeysExact(t, tutor, "name", "tutor_id", "username")
	tutorID := jsonInt(t, tutor["tutor_id"])

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/tutor/%d/status", tutorID), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "status")

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/tutor/%d/password", tutorID),
		map[string]any{"password": "newpass123"})
	assertDataNull(t, rec, http.StatusOK)

	rec = doWithToken(t, r, token, http.MethodDelete, fmt.Sprintf("/api/admin/tutor/%d", tutorID), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "tutor_id")

	// ===== 企业招聘者 =====
	recruitBody := map[string]any{
		"username": "recruit1", "password": "recruit123",
		"company_name": "叉车维修有限公司", "credit_code": "91110000MA12345678",
		"business_scope": "叉车维修", "contact_name": "张三",
		"contact_phone": "13800000002", "contact_email": "zhang@example.com",
	}
	rec = doWithToken(t, r, token, http.MethodPost, "/api/admin/recruiters", recruitBody)
	recruiter := adminObject(t, rec, http.StatusCreated)
	// 创建 10 字段（含 status），见 ADR-0048 片二保留的现状差异
	assertKeysExact(t, recruiter,
		"business_scope", "company_name", "contact_email", "contact_name", "contact_phone",
		"credit_code", "id", "status", "username", "wechat")
	recruiterID := jsonInt(t, recruiter["id"])

	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/recruiters", nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "items", "page", "total")

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/recruiters/%d", recruiterID), recruitBody)
	edited := adminObject(t, rec, http.StatusOK)
	// 编辑 9 字段（比创建少一个 status）—— 片二记录的现状差异，本片按字节不变保留
	assertKeysExact(t, edited,
		"business_scope", "company_name", "contact_email", "contact_name", "contact_phone",
		"credit_code", "id", "username", "wechat")

	// data 是空对象 {}（不是 null）：RecruiterPasswordResetResult 保形
	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/recruiters/%d/password", recruiterID),
		map[string]any{"password": "newpass123"})
	assertKeysExact(t, adminObject(t, rec, http.StatusOK))

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/recruiters/%d/status", recruiterID), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "status")
}

// TestAdminCoursesStaffPublicStateContract 走真实管理员 HTTP 路由，验证员工端公开状态读模型：
// 显式开关、资格、全部原因、canonical 分类，以及 legacy 桶的后端计数/分页。
func TestAdminCoursesStaffPublicStateContract(t *testing.T) {
	t.Parallel()
	r, db, token := newAdminContractEnv(t)

	credentials := []model.Credential{
		{Code: "staff-public-active", Name: "有效分类证件", Category: "special_operation", Status: 1},
		{Code: "staff-public-disabled", Name: "停用分类证件", Category: "special_operation", Status: 1},
	}
	if err := db.Create(&credentials).Error; err != nil {
		t.Fatal(err)
	}
	activeCategory := model.TrainingCategory{Name: "有效分类", Status: 1, LegacyCredentialID: &credentials[0].ID}
	disabledCategory := model.TrainingCategory{Name: "停用分类", Status: 0, LegacyCredentialID: &credentials[1].ID}
	unmappedCategory := model.TrainingCategory{Name: "未映射分类", Status: 1}
	if err := db.Create(&activeCategory).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&disabledCategory).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&unmappedCategory).Error; err != nil {
		t.Fatal(err)
	}
	courses := []model.Course{
		{Name: "公开课", Status: 1, CategoryID: &activeCategory.ID},
		{Name: "关闭公开课", Status: 1, CategoryID: &activeCategory.ID, PublicHidden: true},
		{Name: "未发布课", Status: 1, CategoryID: &activeCategory.ID},
		{Name: "停用分类课", Status: 1, CategoryID: &disabledCategory.ID},
		{Name: "未映射分类课", Status: 1, CategoryID: &unmappedCategory.ID},
		{Name: "空分类课", Status: 1},
	}
	if err := db.Create(&courses).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Course{}).Where("course_id = ?", courses[2].CourseID).Update("status", 0).Error; err != nil {
		t.Fatal(err)
	}

	rec := doWithToken(t, r, token, http.MethodGet, "/api/admin/courses?page=1&page_size=10", nil)
	page := adminObject(t, rec, http.StatusOK)
	assertKeysExact(t, page, "courses", "facets", "page", "pages", "total")
	if got := jsonInt(t, page["total"]); got != len(courses) {
		t.Fatalf("管理端课程总数 = %d, want %d", got, len(courses))
	}
	var facets struct {
		Total      int64 `json:"total"`
		Legacy     int64 `json:"legacy"`
		Categories []struct {
			CategoryID int   `json:"category_id"`
			Total      int64 `json:"total"`
		} `json:"categories"`
	}
	if err := json.Unmarshal(page["facets"], &facets); err != nil {
		t.Fatal(err)
	}
	if facets.Total != int64(len(courses)) || facets.Legacy != 3 {
		t.Fatalf("管理端课程 facets 错误: %+v", facets)
	}
	var items []map[string]json.RawMessage
	if err := json.Unmarshal(page["courses"], &items); err != nil {
		t.Fatal(err)
	}
	byName := make(map[string]map[string]json.RawMessage, len(items))
	for _, item := range items {
		var name string
		if err := json.Unmarshal(item["name"], &name); err != nil {
			t.Fatal(err)
		}
		byName[name] = item
		if _, ok := item["public_state"]; !ok {
			t.Fatalf("员工端课程缺少 public_state: %s", item["name"])
		}
		if _, ok := item["public_eligibility"]; !ok {
			t.Fatalf("员工端课程应保留既有 public_eligibility: %s", item["name"])
		}
		if _, ok := item["category"]; !ok && name != "空分类课" {
			t.Fatalf("员工端课程应保留既有 category: %s", item["name"])
		}
	}
	assertStaffPublicState(t, byName["公开课"], true, true, activeCategory.ID, []string{})
	assertStaffPublicState(t, byName["关闭公开课"], false, false, activeCategory.ID, []string{"manually_hidden"})
	assertStaffPublicState(t, byName["停用分类课"], true, false, disabledCategory.ID, []string{"category_disabled"})
	assertStaffPublicState(t, byName["未映射分类课"], true, false, unmappedCategory.ID, []string{"category_unmapped"})
	assertStaffPublicState(t, byName["空分类课"], true, false, 0, []string{"category_missing"})

	for _, tc := range []struct {
		status     string
		wantStatus int16
		wantTotal  int
		wantName   string
	}{
		{status: "0", wantStatus: 0, wantTotal: 1, wantName: "未发布课"},
		{status: "1", wantStatus: 1, wantTotal: len(courses) - 1, wantName: "公开课"},
	} {
		rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/courses?status="+tc.status, nil)
		filtered := adminObject(t, rec, http.StatusOK)
		if got := jsonInt(t, filtered["total"]); got != tc.wantTotal {
			t.Fatalf("status=%s 课程总数 = %d, want %d", tc.status, got, tc.wantTotal)
		}
		var filteredItems []map[string]json.RawMessage
		if err := json.Unmarshal(filtered["courses"], &filteredItems); err != nil {
			t.Fatal(err)
		}
		if len(filteredItems) != tc.wantTotal {
			t.Fatalf("status=%s 返回条数 = %d, want %d", tc.status, len(filteredItems), tc.wantTotal)
		}
		found := false
		for _, item := range filteredItems {
			var name string
			var status int16
			if err := json.Unmarshal(item["name"], &name); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(item["status"], &status); err != nil {
				t.Fatal(err)
			}
			if status != tc.wantStatus {
				t.Fatalf("status=%s 返回了 status=%d 的课程 %s", tc.status, status, name)
			}
			if name == tc.wantName {
				found = true
			}
		}
		if !found {
			t.Fatalf("status=%s 结果缺少课程 %s", tc.status, tc.wantName)
		}
	}

	rec = doWithToken(t, r, token, http.MethodGet, fmt.Sprintf("/api/admin/course/%d", courses[1].CourseID), nil)
	detail := adminObject(t, rec, http.StatusOK)
	assertStaffPublicState(t, detail, false, false, activeCategory.ID, []string{"manually_hidden"})

	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/courses?category_id=legacy&page=2&page_size=2", nil)
	legacyPage := adminObject(t, rec, http.StatusOK)
	if got := jsonInt(t, legacyPage["total"]); got != 3 {
		t.Fatalf("legacy 桶后端计数 = %d, want 3", got)
	}
	if got := jsonInt(t, legacyPage["pages"]); got != 2 {
		t.Fatalf("legacy 桶后端页数 = %d, want 2", got)
	}
	var legacyItems []map[string]json.RawMessage
	if err := json.Unmarshal(legacyPage["courses"], &legacyItems); err != nil {
		t.Fatal(err)
	}
	if len(legacyItems) != 1 {
		t.Fatalf("legacy 桶第二页条数 = %d, want 1", len(legacyItems))
	}
}

func assertStaffPublicState(t *testing.T, item map[string]json.RawMessage, wantVisible, wantEligible bool, wantCategoryID int, wantReasons []string) {
	t.Helper()
	raw, ok := item["public_state"]
	if !ok {
		t.Fatalf("缺少 public_state: %v", item)
	}
	var state struct {
		PublicVisibility bool `json:"public_visibility"`
		Eligibility      struct {
			Eligible bool     `json:"eligible"`
			Reasons  []string `json:"reasons"`
		} `json:"eligibility"`
		Category *struct {
			ID int `json:"id"`
		} `json:"category"`
	}
	if err := json.Unmarshal(raw, &state); err != nil {
		t.Fatalf("public_state 不是对象: %v raw=%s", err, raw)
	}
	if state.PublicVisibility != wantVisible || state.Eligibility.Eligible != wantEligible {
		t.Fatalf("public_state 开关/资格不符: %+v", state)
	}
	if state.Eligibility.Reasons == nil || len(state.Eligibility.Reasons) != len(wantReasons) {
		t.Fatalf("public_state 原因 = %v, want %v", state.Eligibility.Reasons, wantReasons)
	}
	for i := range wantReasons {
		if state.Eligibility.Reasons[i] != wantReasons[i] {
			t.Fatalf("public_state 原因 = %v, want %v", state.Eligibility.Reasons, wantReasons)
		}
	}
	if wantCategoryID == 0 {
		if state.Category != nil {
			t.Fatalf("空分类应省略 category 或返回 null, got %+v", state.Category)
		}
	} else if state.Category == nil || state.Category.ID != wantCategoryID {
		t.Fatalf("canonical 分类 = %+v, want id=%d", state.Category, wantCategoryID)
	}
}

// TestAdminContract_StatisticsCoursesChapters 统计 / 课程 / 章节端点。
func TestAdminContract_StatisticsCoursesChapters(t *testing.T) {
	t.Parallel()
	r, _, token := newAdminContractEnv(t)
	credential := doWithToken(t, r, token, http.MethodPost, "/api/admin/credential", map[string]any{
		"code": "admin-contract-course", "name": "管理契约证件", "category": "special_operation", "status": 1,
	})
	credentialID := jsonInt(t, adminObject(t, credential, http.StatusCreated)["id"])
	category := doWithToken(t, r, token, http.MethodPost, "/api/admin/catalog/categories", map[string]any{
		"name": "维修", "status": 1, "legacy_credential_id": credentialID,
	})
	categoryObject := adminObject(t, category, http.StatusCreated)
	categoryID := jsonInt(t, categoryObject["id"])
	if got := jsonInt(t, categoryObject["legacy_credential_id"]); got != credentialID {
		t.Fatalf("分类创建应回显证件映射, got %d want %d", got, credentialID)
	}

	rec := doWithToken(t, r, token, http.MethodGet, "/api/admin/statistics", nil)
	stats := adminObject(t, rec, http.StatusOK)
	assertKeysExact(t, stats, "overview", "course_stats")
	var overview map[string]json.RawMessage
	if err := json.Unmarshal(stats["overview"], &overview); err != nil {
		t.Fatalf("overview 不是对象: %v", err)
	}
	assertKeysExact(t, overview, "active_today", "total_courses", "total_students", "total_study_duration")

	// 建两门同分类课程（供排序交换）
	courseBody := func(name string) map[string]any {
		return map[string]any{"name": name, "category_id": categoryID, "theory_hours": 4, "practice_hours": 2, "course_type": "video"}
	}
	rec = doWithToken(t, r, token, http.MethodPost, "/api/admin/course", courseBody("课程A"))
	c1 := adminObject(t, rec, http.StatusCreated)
	// CourseDTO 必填面（可选键 certificate_name / credential / specialty / level / points_price /
	// student_count / chapters 取决于填充路径，这里只钉必填）
	assertHasKeys(t, c1, "course_id", "name", "status", "created_at", "cover_image", "description",
		"duration", "is_hot", "is_featured", "theory_hours", "practice_hours", "sort_order", "course_type",
		"specialty_id", "level_id", "credential_id", "certificate_template_id",
		"chapter_count", "prerequisite_course_ids", "category_id")
	courseID1 := jsonInt(t, c1["course_id"])
	rec = doWithToken(t, r, "", http.MethodGet, fmt.Sprintf("/api/courses/%d", courseID1), nil)
	public := adminObject(t, rec, http.StatusOK)
	var publicCategory struct {
		ID int `json:"id"`
	}
	if err := json.Unmarshal(public["category"], &publicCategory); err != nil || publicCategory.ID != categoryID {
		t.Fatalf("公开课程分类与建档值不一致: %s", rec.Body.String())
	}

	rec = doWithToken(t, r, token, http.MethodPost, "/api/admin/course", courseBody("课程B"))
	courseID2 := jsonInt(t, adminObject(t, rec, http.StatusCreated)["course_id"])

	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/courses", nil)
	adminCourses := adminObject(t, rec, http.StatusOK)
	assertKeysExact(t, adminCourses, "courses", "facets", "page", "pages", "total")
	var courseFacets map[string]json.RawMessage
	if err := json.Unmarshal(adminCourses["facets"], &courseFacets); err != nil {
		t.Fatalf("facets 不是对象: %v", err)
	}
	assertKeysExact(t, courseFacets, "total", "legacy", "categories")
	if got := jsonInt(t, courseFacets["total"]); got != 2 {
		t.Fatalf("管理端课程 facets 总数 = %d, want 2", got)
	}
	var facetCategories []map[string]json.RawMessage
	if err := json.Unmarshal(courseFacets["categories"], &facetCategories); err != nil {
		t.Fatalf("facets.categories 不是数组: %v", err)
	}
	if len(facetCategories) != 1 {
		t.Fatalf("管理端课程 facets 分类数 = %d, want 1", len(facetCategories))
	}
	assertKeysExact(t, facetCategories[0], "category_id", "total")
	if got := jsonInt(t, facetCategories[0]["category_id"]); got != categoryID {
		t.Fatalf("管理端课程 facets 分类 ID = %d, want %d", got, categoryID)
	}
	if got := jsonInt(t, facetCategories[0]["total"]); got != 2 {
		t.Fatalf("管理端课程 facets 分类计数 = %d, want 2", got)
	}

	rec = doWithToken(t, r, token, http.MethodGet, fmt.Sprintf("/api/admin/courses?category_id=%d", categoryID), nil)
	filtered := adminObject(t, rec, http.StatusOK)
	if got := jsonInt(t, filtered["total"]); got != 2 {
		t.Fatalf("按分类筛选应返回 2 门课, got %d", got)
	}
	var filteredCourses []map[string]json.RawMessage
	if err := json.Unmarshal(filtered["courses"], &filteredCourses); err != nil {
		t.Fatal(err)
	}
	for _, item := range filteredCourses {
		assertHasKeys(t, item, "category", "public_eligibility")
	}
	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/courses?category_id=bad", nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("非法分类筛选应 400, got %d: %s", rec.Code, rec.Body.String())
	}

	rec = doWithToken(t, r, token, http.MethodGet, fmt.Sprintf("/api/admin/course/%d", courseID1), nil)
	detail := adminObject(t, rec, http.StatusOK)
	assertHasKeys(t, detail, "course_id", "name", "status", "chapters", "category", "public_eligibility")
	var chapters []json.RawMessage
	if err := json.Unmarshal(detail["chapters"], &chapters); err != nil {
		t.Fatalf("chapters 不是数组: %v", err)
	}

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/course/%d", courseID1),
		map[string]any{"name": "课程A改"})
	assertHasKeys(t, adminObject(t, rec, http.StatusOK), "course_id", "name", "status")

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/course/%d/sort", courseID1),
		map[string]any{"swap_with": courseID2})
	assertDataNull(t, rec, http.StatusOK)

	// ===== 章节 =====
	// 本课是 video 类型（courseBody 写死），章节内容形态必须同质（#2760 内容级互斥），
	// 故显式带 content_type=video —— 不带就落默认 text，会被护栏拒。
	rec = doWithToken(t, r, token, http.MethodPost, fmt.Sprintf("/api/admin/course/%d/chapter", courseID1),
		map[string]any{"title": "第一章", "content": "正文", "content_type": "video", "order_num": 1})
	chapter := adminObject(t, rec, http.StatusCreated)
	assertHasKeys(t, chapter, "chapter_id", "course_id", "title", "content", "content_type",
		"created_at", "description", "duration", "file_url", "order_num")
	chapterID := jsonInt(t, chapter["chapter_id"])

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/chapter/%d", chapterID),
		map[string]any{"title": "第一章改"})
	assertHasKeys(t, adminObject(t, rec, http.StatusOK), "chapter_id", "course_id", "title")

	rec = doWithToken(t, r, token, http.MethodDelete, fmt.Sprintf("/api/admin/chapter/%d", chapterID), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "chapter_id")

	rec = doWithToken(t, r, token, http.MethodDelete, fmt.Sprintf("/api/admin/course/%d", courseID1), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "course_id")
}

// TestAdminContract_AIConfigsBindingsReviewAudit AI 配置 / 功能绑定 / 资料审核 / 审计日志。
func TestAdminContract_AIConfigsBindingsReviewAudit(t *testing.T) {
	t.Parallel()
	r, db, token := newAdminContractEnv(t)

	// ===== AI 配置 =====
	rec := doWithToken(t, r, token, http.MethodPost, "/api/admin/ai-configs",
		map[string]any{"name": "主配置", "api_key": "sk-test", "base_url": "https://api.example.com", "model": "gpt-x"})
	assertDataNull(t, rec, http.StatusOK)

	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/ai-configs", nil)
	raw := adminData(t, rec, http.StatusOK)
	var configs []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &configs); err != nil {
		t.Fatalf("data 不是数组: %v raw=%s", err, string(raw))
	}
	if len(configs) != 1 {
		t.Fatalf("配置数 = %d, 期望 1", len(configs))
	}
	assertKeysExact(t, configs[0], "id", "name", "api_key", "base_url", "model", "reasoning_effort",
		"temperature", "description", "is_active", "created_at", "updated_at")
	configID := jsonInt(t, configs[0]["id"])

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/ai-configs/%d", configID),
		map[string]any{"name": "主配置改", "base_url": "https://api.example.com", "model": "gpt-x"})
	assertDataNull(t, rec, http.StatusOK)

	// ===== 功能绑定（全量展示：未绑定功能的可选键缺省） =====
	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/ai-feature-bindings", nil)
	raw = adminData(t, rec, http.StatusOK)
	var bindings []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &bindings); err != nil {
		t.Fatalf("data 不是数组: %v raw=%s", err, string(raw))
	}
	if len(bindings) != len(aiassistant.AllAIFeatures) {
		t.Fatalf("绑定列表条数 = %d, 期望全部功能 %d 条", len(bindings), len(aiassistant.AllAIFeatures))
	}
	assertHasKeys(t, bindings[0], "feature_key", "feature_label")

	featureKey := aiassistant.AllAIFeatures[0]
	rec = doWithToken(t, r, token, http.MethodPut, "/api/admin/ai-feature-bindings/"+featureKey,
		map[string]any{"config_id": configID})
	assertDataNull(t, rec, http.StatusOK)

	rec = doWithToken(t, r, token, http.MethodDelete,
		fmt.Sprintf("/api/admin/ai-feature-bindings/%s/configs/%d", featureKey, configID), nil)
	assertDataNull(t, rec, http.StatusOK)

	rec = doWithToken(t, r, token, http.MethodDelete, fmt.Sprintf("/api/admin/ai-configs/%d", configID), nil)
	assertDataNull(t, rec, http.StatusOK)

	// ===== 资料审核 =====
	student := seedAdminContractStudent(t, db, "stu1")
	pending := model.ProfileChangeRequest{
		UserID: student.ID, FieldType: model.ProfileFieldNickname,
		OldValue: "旧昵称", NewValue: "新昵称", Status: model.ProfileStatusPending, CreatedAt: testutil.Now(),
	}
	if err := db.Create(&pending).Error; err != nil {
		t.Fatalf("插入待审请求失败: %v", err)
	}
	pending2 := pending
	pending2.ID = 0
	pending2.NewValue = "另一个昵称"
	if err := db.Create(&pending2).Error; err != nil {
		t.Fatalf("插入第二条待审请求失败: %v", err)
	}

	reviewKeys := []string{"id", "user_id", "username", "avatar_url", "field_type",
		"old_value", "new_value", "status", "reject_reason", "created_at"}

	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/profile-reviews", nil)
	page := adminObject(t, rec, http.StatusOK)
	assertKeysExact(t, page, "page", "pages", "requests", "total")
	var requests []map[string]json.RawMessage
	if err := json.Unmarshal(page["requests"], &requests); err != nil {
		t.Fatalf("requests 不是数组: %v", err)
	}
	if len(requests) != 2 {
		t.Fatalf("待审条数 = %d, 期望 2", len(requests))
	}
	assertHasKeys(t, requests[0], reviewKeys...)

	rec = doWithToken(t, r, token, http.MethodPost,
		fmt.Sprintf("/api/admin/profile-reviews/%d/approve", pending.ID), map[string]any{})
	approved := adminObject(t, rec, http.StatusOK)
	assertHasKeys(t, approved, append(reviewKeys, "reviewed_by", "reviewed_at")...)

	rec = doWithToken(t, r, token, http.MethodPost,
		fmt.Sprintf("/api/admin/profile-reviews/%d/reject", pending2.ID), map[string]any{"reason": "头像不清晰"})
	assertHasKeys(t, adminObject(t, rec, http.StatusOK), reviewKeys...)

	// ===== 审计日志（管理端写操作已被审计中间件记录） =====
	rec = doWithToken(t, r, token, http.MethodGet, "/api/admin/audit-logs", nil)
	logs := adminObject(t, rec, http.StatusOK)
	assertKeysExact(t, logs, "items", "page", "pages", "total")
	var items []map[string]json.RawMessage
	if err := json.Unmarshal(logs["items"], &items); err != nil {
		t.Fatalf("items 不是数组: %v", err)
	}
	if len(items) == 0 {
		t.Fatal("审计日志为空：管理端写操作应已被中间件记录")
	}
	// detail 为 JSONB（注解侧 swaggertype:"object" + x-optional）——审计中间件恒写入，故键在
	assertKeysExact(t, items[0], "id", "actor_id", "actor_role", "actor_name", "action", "path",
		"method", "request_id", "ip", "status", "detail", "created_at")
}

// TestFeaturedContract_AdminEndpoints 精选内容管理端端点（含 201 创建与发布态流转）。
func TestFeaturedContract_AdminEndpoints(t *testing.T) {
	t.Parallel()
	r, _, token := newAdminContractEnv(t)

	rec := doWithToken(t, r, token, http.MethodGet, "/api/admin/featured-contents", nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "items", "page", "pages", "total")

	rec = doWithToken(t, r, token, http.MethodPost, "/api/admin/featured-content",
		map[string]any{"title": "精选一", "category": "industry", "summary": "摘要", "content": "正文"})
	created := adminObject(t, rec, http.StatusCreated)
	// FeaturedContentAdminDetailDTO 全字段必填（published_at / scheduled_at 可空但键在）
	assertKeysExact(t, created, "category", "category_label", "content", "content_id", "content_type",
		"cover_image", "created_at", "language", "docx_blocks", "docx_convert_attempted_at", "docx_convert_error",
		"docx_convert_status", "docx_url", "published_at", "scheduled_at", "sort_order",
		"source", "status", "summary", "title", "updated_at", "view_count")
	contentID := jsonInt(t, created["content_id"])

	rec = doWithToken(t, r, token, http.MethodGet, fmt.Sprintf("/api/admin/featured-content/%d", contentID), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "category", "category_label", "content",
		"content_id", "content_type", "cover_image", "created_at", "language", "docx_blocks",
		"docx_convert_attempted_at", "docx_convert_error", "docx_convert_status", "docx_url",
		"published_at", "scheduled_at", "sort_order", "source", "status", "summary", "title",
		"updated_at", "view_count")

	rec = doWithToken(t, r, token, http.MethodPut, fmt.Sprintf("/api/admin/featured-content/%d", contentID),
		map[string]any{"title": "精选一改"})
	assertHasKeys(t, adminObject(t, rec, http.StatusOK), "content_id", "title", "status")

	rec = doWithToken(t, r, token, http.MethodPost, fmt.Sprintf("/api/admin/featured-content/%d/publish", contentID), nil)
	published := adminObject(t, rec, http.StatusOK)
	assertHasKeys(t, published, "content_id", "status", "published_at")
	if got := jsonInt(t, published["status"]); got != 1 {
		t.Fatalf("发布后 status = %d, 期望 1", got)
	}

	rec = doWithToken(t, r, token, http.MethodDelete, fmt.Sprintf("/api/admin/featured-content/%d", contentID), nil)
	assertKeysExact(t, adminObject(t, rec, http.StatusOK), "content_id")
}

// TestFeaturedContract_ScheduledPublish 内容精选「指定发布时间 / 定时发布」的 HTTP 契约（#1748）。
//
// 与 internal/featured 的语义矩阵测试分工：那边锁「一次写请求之后库里是什么状态」，
// 这里锁**HTTP 面**——具名 400 的落点、`state` 查询参数的接线、以及定时内容在真实路由下
// 对公开读路径确实不可见（用户故事 8/13：这条只有跑真实路由才算验过）。
func TestFeaturedContract_ScheduledPublish(t *testing.T) {
	t.Parallel()
	r, _, token := newAdminContractEnv(t)

	now := time.Now()
	past := now.Add(-26 * time.Hour).In(clock.Location()).Format(time.RFC3339)
	future := now.Add(2 * time.Hour).In(clock.Location()).Format(time.RFC3339)

	// 补录：发布时间在 26 小时前 ⇒ 建完即已发布，published_at 就是入参那个时刻
	rec := doWithToken(t, r, token, http.MethodPost, "/api/admin/featured-content",
		map[string]any{"title": "补录", "category": "industry", "status": 1, "published_at": past})
	backfilled := adminObject(t, rec, http.StatusCreated)
	if got := jsonInt(t, backfilled["status"]); got != 1 {
		t.Fatalf("补录后 status = %d，期望 1", got)
	}
	if got := adminTime(t, backfilled["published_at"]); !got.Equal(mustRFC3339(t, past)) {
		t.Fatalf("补录后 published_at = %s，期望 %s", got, past)
	}
	backfillID := jsonInt(t, backfilled["content_id"])

	// 定时：发布时间在 2 小时后 ⇒ 存成草稿 + scheduled_at，published_at 为空
	rec = doWithToken(t, r, token, http.MethodPost, "/api/admin/featured-content",
		map[string]any{"title": "定时", "category": "industry", "status": 1, "published_at": future})
	scheduled := adminObject(t, rec, http.StatusCreated)
	if got := jsonInt(t, scheduled["status"]); got != 0 {
		t.Fatalf("定时内容 status = %d，期望 0（靠保持草稿态实现不可见）", got)
	}
	if got := adminTime(t, scheduled["scheduled_at"]); !got.Equal(mustRFC3339(t, future)) {
		t.Fatalf("scheduled_at = %s，期望 %s", got, future)
	}
	if null := strings.TrimSpace(string(scheduled["published_at"])); null != "null" {
		t.Fatalf("定时内容的 published_at 应为 null，got %s", null)
	}
	scheduledID := jsonInt(t, scheduled["content_id"])

	// 公开面：定时内容不可见（列表只统计补录那一篇；详情与阅读量端点 404）
	pubList := adminObject(t, doWithToken(t, r, token, http.MethodGet, "/api/featured-contents", nil), http.StatusOK)
	if got := jsonInt(t, pubList["total"]); got != 1 {
		t.Fatalf("公开列表 total = %d，期望 1（定时内容不可见）", got)
	}
	if rec := testutil.PerformRequest(r, "GET", fmt.Sprintf("/api/featured-content/%d", scheduledID)); rec.Code != http.StatusNotFound {
		t.Fatalf("定时内容公开详情 = %d，期望 404", rec.Code)
	}
	if rec := testutil.PerformRequest(r, "POST", fmt.Sprintf("/api/featured-content/%d/view", scheduledID)); rec.Code != http.StatusNotFound {
		t.Fatalf("定时内容阅读量端点 = %d，期望 404", rec.Code)
	}

	// 管理端三态过滤：scheduled 只命中定时那一篇，draft 为 0，published 命中补录那一篇
	for _, c := range []struct {
		state string
		want  int
	}{{"scheduled", 1}, {"draft", 0}, {"published", 1}} {
		rec := doWithToken(t, r, token, http.MethodGet, "/api/admin/featured-contents?state="+c.state, nil)
		page := adminObject(t, rec, http.StatusOK)
		if got := jsonInt(t, page["total"]); got != c.want {
			t.Fatalf("state=%s 命中 %d 行，期望 %d", c.state, got, c.want)
		}
	}

	// 立即发布：无 body 的 POST 仍是「立刻上线」（旧客户端行为不变，用户故事 22）
	rec = doWithToken(t, r, token, http.MethodPost, fmt.Sprintf("/api/admin/featured-content/%d/publish", scheduledID), nil)
	published := adminObject(t, rec, http.StatusOK)
	if got := jsonInt(t, published["status"]); got != 1 {
		t.Fatalf("立即发布后 status = %d，期望 1", got)
	}
	if got := adminTime(t, published["scheduled_at"]); !got.IsZero() {
		t.Fatalf("立即发布后 scheduled_at 应清空，got %s", got)
	}
	pubList = adminObject(t, doWithToken(t, r, token, http.MethodGet, "/api/featured-contents", nil), http.StatusOK)
	if got := jsonInt(t, pubList["total"]); got != 2 {
		t.Fatalf("发布后公开列表 total = %d，期望 2", got)
	}

	// 400 三态：非法时间 / 草稿带时间 / state 非法（都是「该改请求」，不是「服务坏了」）
	badTime := doWithToken(t, r, token, http.MethodPost, "/api/admin/featured-content",
		map[string]any{"title": "坏时间", "category": "industry", "status": 1, "published_at": "2026-13-32T09:00:00+08:00"})
	if badTime.Code != http.StatusBadRequest {
		t.Fatalf("非法时间 = %d，期望 400（body=%s）", badTime.Code, badTime.Body.String())
	}
	// 越界（1999 / 11 年后）与格式错误同属「输入不合法」⇒ 400
	for _, outOfRange := range []string{
		"1999-12-31T23:59:59+08:00",
		now.AddDate(11, 0, 0).In(clock.Location()).Format(time.RFC3339),
	} {
		rec := doWithToken(t, r, token, http.MethodPost, "/api/admin/featured-content",
			map[string]any{"title": "越界时间", "category": "industry", "status": 1, "published_at": outOfRange})
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("越界时间 %s = %d，期望 400（body=%s）", outOfRange, rec.Code, rec.Body.String())
		}
	}
	draftWithTime := doWithToken(t, r, token, http.MethodPost, "/api/admin/featured-content",
		map[string]any{"title": "草稿带时间", "category": "industry", "status": 0, "published_at": past})
	if draftWithTime.Code != http.StatusBadRequest {
		t.Fatalf("草稿带时间 = %d，期望 400（body=%s）", draftWithTime.Code, draftWithTime.Body.String())
	}
	badState := doWithToken(t, r, token, http.MethodGet, "/api/admin/featured-contents?state=bogus", nil)
	if badState.Code != http.StatusBadRequest {
		t.Fatalf("非法 state = %d，期望 400", badState.Code)
	}

	// 清理：两条都要删掉（同一用例里后续断言只依赖本用例的数据，删不删都不影响，但留着更脏）
	for _, id := range []int{backfillID, scheduledID} {
		doWithToken(t, r, token, http.MethodDelete, fmt.Sprintf("/api/admin/featured-content/%d", id), nil)
	}
}

// adminTime 解出 DTO 里的时间串（ISO，+08:00）；null 与缺键都返回零值。
func adminTime(t *testing.T, raw json.RawMessage) time.Time {
	t.Helper()
	if len(raw) == 0 || strings.TrimSpace(string(raw)) == "null" {
		return time.Time{}
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		t.Fatalf("期望时间字符串, got %s", string(raw))
	}
	parsed, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatalf("时间串不是 RFC3339: %s", s)
	}
	return parsed
}

// mustRFC3339 解析测试自造的 RFC3339 串（写错即用例自身的问题，直接 Fatal）。
func mustRFC3339(t *testing.T, s string) time.Time {
	t.Helper()
	parsed, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatalf("用例自造的 RFC3339 串不合法: %s (%v)", s, err)
	}
	return parsed
}

func TestAdminContract_CourseSortNeighbors(t *testing.T) {
	t.Parallel()
	r, db, token := newAdminContractEnv(t)
	category := testutil.SeedTrainingCategory(t, db, "维修")
	first := model.Course{Name: "第一门", CategoryID: &category.ID, SortOrder: 1, Status: 1, CreatedAt: testutil.Now()}
	second := model.Course{Name: "第二门", CategoryID: &category.ID, SortOrder: 2, Status: 1, CreatedAt: testutil.Now()}
	if err := db.Create(&first).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&second).Error; err != nil {
		t.Fatal(err)
	}

	rec := doWithToken(t, r, token, http.MethodGet, fmt.Sprintf("/api/admin/course/%d/sort-neighbors", first.CourseID), nil)
	var body struct {
		PreviousID *int `json:"previous_id"`
		NextID     *int `json:"next_id"`
	}
	if err := json.Unmarshal(adminData(t, rec, http.StatusOK), &body); err != nil {
		t.Fatal(err)
	}
	if body.PreviousID != nil || body.NextID == nil || *body.NextID != second.CourseID {
		t.Fatalf("排序邻居契约错误: %+v", body)
	}
}

// TestAdminContract_ExportRoutes 导出路由（非统一信封的 CSV 附件）：
// 三条路由改由具名包装方法承载注解（swag 只认函数声明的注释块），这里钉住路由没被改坏。
func TestAdminContract_ExportRoutes(t *testing.T) {
	t.Parallel()
	r, _, token := newAdminContractEnv(t)
	for _, kind := range []string{"students", "questions", "evaluations"} {
		rec := doWithToken(t, r, token, http.MethodGet, "/api/admin/export/"+kind, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /admin/export/%s 期望 200, got %d body=%s", kind, rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/csv") {
			t.Errorf("/admin/export/%s Content-Type = %q, 期望 text/csv", kind, ct)
		}
		if cd := rec.Header().Get("Content-Disposition"); !strings.Contains(cd, "attachment") {
			t.Errorf("/admin/export/%s Content-Disposition = %q, 期望 attachment", kind, cd)
		}
		if strings.HasPrefix(strings.TrimSpace(rec.Body.String()), "{") {
			t.Errorf("/admin/export/%s 响应不是 CSV（疑似走了统一信封）", kind)
		}
	}
}
