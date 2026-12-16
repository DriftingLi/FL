// 契约测试 #3289：简历库与岗位列表的 keyword 在**真实路由链**上的行为。
//
// 两条判据只有走 HTTP 面才立得住：
//   - 简历库的 keyword **不得命中敏感明文**（电话 / 微信 / 证件号）——这是票面 AC 里最硬的一条；
//     只测 service 层证明不了「handler 真的把 keyword 传下去了」，而参数被悄悄丢掉时
//     返回的是全量结果，看起来「有结果」很容易被写成假绿；
//   - 岗位列表的 keyword 与既有筛选 AND，且分页与 apply_state 回填不受影响。
package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"testing"
	"time"

	"forklift-training/internal/config"
	"forklift-training/internal/core"
	"forklift-training/internal/model"
	"forklift-training/internal/security"
	"forklift-training/internal/testutil"
)

func TestRecruitAndJobKeywordContract(t *testing.T) {
	t.Parallel()
	testutil.SetTestGinMode()
	db := testutil.NewMemoryDB(t)

	pos := model.Position{Code: "kw_pos", Name: "叉车维修技师", Status: 1}
	if err := db.Create(&pos).Error; err != nil {
		t.Fatalf("create position: %v", err)
	}

	pwd, _ := core.HashPassword("pass1234")
	stu1 := seedStudent(t, db, "kwStu1", pwd)
	stu2 := seedStudent(t, db, "kwStu2", pwd)
	now := time.Now()
	ip := func(v int) *int { return &v }
	// stu1：公开字段里含「液压」；敏感明文里含「999」。
	// stu2：公开字段里都没有「液压」，但**电话里含 999**——敏感零命中的反证就靠它。
	card1 := model.JobCard{
		UserID: stu1.ID, RealName: "张三丰", ContactPhone: "13800009999", Wechat: "zhang_wx_999",
		Region: "江苏省/苏州市", ExpectedPositionID: &pos.PositionID, ExpectedPositionExtra: "液压维修",
		ExpectedRegions: model.JSONB([]byte(`["江苏省/苏州市"]`)), SalaryMin: ip(8000), SalaryMax: ip(12000),
		AvailableIn: "immediate", JobNature: "fulltime", ExperienceYears: 5,
		SelfIntro:            "熟悉液压系统排障",
		ResumeExperiences:    model.JSONB([]byte(`[{"company":"A公司","role":"维修工","desc":"修液压泵"}]`)),
		ResumeCertifications: model.JSONB([]byte(`[{"credential_id":1,"cert_no":"CERT_KW_999","expire_date":"2028-01-01"}]`)),
		Visibility:           "open", CreatedAt: now, UpdatedAt: now,
	}
	card2 := model.JobCard{
		UserID: stu2.ID, RealName: "李四", ContactPhone: "13900009999", Wechat: "li_wx_999",
		Region: "浙江省/杭州市", ExpectedPositionID: &pos.PositionID, ExpectedPositionExtra: "电工",
		ExpectedRegions: model.JSONB([]byte(`["浙江省/杭州市"]`)), AvailableIn: "1w", JobNature: "parttime",
		ExperienceYears: 2, SelfIntro: "电气维护",
		ResumeExperiences:    model.JSONB([]byte(`[{"company":"B公司","role":"电工","desc":"配电"}]`)),
		ResumeCertifications: model.JSONB([]byte(`[{"credential_id":1,"cert_no":"CERT_KW_888","expire_date":"2029-01-01"}]`)),
		Visibility:           "open", CreatedAt: now, UpdatedAt: now,
	}
	for _, c := range []model.JobCard{card1, card2} {
		if err := db.Create(&c).Error; err != nil {
			t.Fatalf("create card: %v", err)
		}
	}

	// 两个职位：标题含「叉车」的、只有描述含「叉车」的。
	jobs := []model.JobPosting{
		{RecruiterID: 1, Title: "叉车维修技师", Description: "负责设备保养", PositionID: &pos.PositionID, Status: "open", PublishedAt: now, CreatedAt: now, UpdatedAt: now},
		{RecruiterID: 1, Title: "仓储管理员", Description: "需会开叉车", PositionID: &pos.PositionID, Status: "open", PublishedAt: now, CreatedAt: now, UpdatedAt: now},
		{RecruiterID: 1, Title: "会计", Description: "账务处理", PositionID: &pos.PositionID, Status: "open", PublishedAt: now, CreatedAt: now, UpdatedAt: now},
	}
	for i := range jobs {
		if err := db.Create(&jobs[i]).Error; err != nil {
			t.Fatalf("create job: %v", err)
		}
	}

	cfg := &config.Config{
		JWTSecretKey: "kw-contract-secret", JWTExpiresHours: 2, JWTRefreshExpiresDays: 7,
		AuthCookie:      config.AuthCookieConfig{Name: "hrwai_token", Secure: false},
		RecruiterCookie: config.RecruiterCookieConfig{Name: "recruiter_token", Secure: false},
	}
	r := NewRouter(newContractDeps(t, db, cfg))

	adminPwd, _ := core.HashPassword("admin123")
	admin := testutil.SeedAdmin(t, db, "adminKw", adminPwd)
	adminToken, _ := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{}).
		Issue(admin.AdminID, admin.Username, "admin")

	createBody := map[string]any{
		"username": "kwRec", "password": "recruit123", "company_name": "关键词测试企业",
		"credit_code": "91110000KW", "business_scope": "叉车维修", "contact_name": "王五",
		"contact_phone": "13800001111", "contact_email": "kwrec@example.com",
	}
	if rec := doWithToken(t, r, adminToken, http.MethodPost, "/api/admin/recruiters", createBody); rec.Code != http.StatusCreated {
		t.Fatalf("create recruiter: %d %s", rec.Code, rec.Body.String())
	}
	login := doJSON(t, r, http.MethodPost, "/api/auth/recruiter-login", map[string]any{"username": "kwRec", "password": "recruit123"})
	var lr loginResp
	if err := json.Unmarshal(login.Body.Bytes(), &lr); err != nil {
		t.Fatalf("parse login: %v", err)
	}
	recToken := lr.Data.Token
	stuToken, _ := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{}).
		Issue(stu1.ID, stu1.Account, "hrwai_user")

	// ===== 简历库 =====
	resumes := func(query string) (int64, []int) {
		t.Helper()
		rec := doWithToken(t, r, recToken, http.MethodGet, "/api/recruit/resumes"+query, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("简历库 %s 应 200, got %d %s", query, rec.Code, rec.Body.String())
		}
		var env struct {
			Data struct {
				Total int64 `json:"total"`
				Items []struct {
					UserID int `json:"user_id"`
				} `json:"items"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatalf("解析简历库 %s 失败: %v", query, err)
		}
		ids := make([]int, 0, len(env.Data.Items))
		for _, it := range env.Data.Items {
			ids = append(ids, it.UserID)
		}
		return env.Data.Total, ids
	}

	// 1. 公开字段命中：期望岗位自由补充「液压维修」。
	if total, ids := resumes("?keyword=" + url.QueryEscape("液压")); total != 1 || ids[0] != stu1.ID {
		t.Fatalf("简历库关键词「液压」应只命中 stu1, got total=%d ids=%v", total, ids)
	}

	// 2. 字典岗位名命中：期望岗位 ID 对应的 positions.name。
	if total, _ := resumes("?keyword=" + url.QueryEscape("叉车维修技师")); total != 2 {
		t.Fatalf("简历库关键词「叉车维修技师」应命中两张（都选了该岗位）, got total=%d", total)
	}

	// 3. 敏感明文零命中：电话 / 微信 / 证件号里的「999」两张卡都有，但不得被搜出来。
	for _, secret := range []string{"999", "13800009999", "zhang_wx_999", "CERT_KW_999"} {
		if total, ids := resumes("?keyword=" + url.QueryEscape(secret)); total != 0 {
			t.Fatalf("敏感值 %q 做关键词必须零命中，实得 total=%d ids=%v", secret, total, ids)
		}
	}

	// 4. 与既有筛选 AND：地区不匹配时关键词命中也要被 AND 掉。
	if total, _ := resumes("?region=" + url.QueryEscape("杭州市") + "&keyword=" + url.QueryEscape("液压")); total != 0 {
		t.Fatalf("region=杭州市 与关键词「液压」应 AND 成 0 条, got total=%d", total)
	}

	// 5. 不传 keyword 时行为不变：两张 open 卡都在。
	if total, _ := resumes(""); total != 2 {
		t.Fatalf("不传 keyword 应返回两张 open 简历, got total=%d", total)
	}

	// 6. 脱敏口径不变：命中的卡仍然打码、且不含电话/微信。
	rec := doWithToken(t, r, recToken, http.MethodGet, "/api/recruit/resumes?keyword="+url.QueryEscape("液压"), nil)
	var raw struct {
		Data struct {
			Items []map[string]json.RawMessage `json:"items"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("解析脱敏卡失败: %v", err)
	}
	if len(raw.Data.Items) != 1 {
		t.Fatalf("脱敏断言期望 1 张卡, got %d", len(raw.Data.Items))
	}
	for _, banned := range []string{"contact_phone", "wechat", "resume_file_url"} {
		if _, ok := raw.Data.Items[0][banned]; ok {
			t.Fatalf("脱敏卡不得含 %q 键", banned)
		}
	}
	var maskedName string
	if err := json.Unmarshal(raw.Data.Items[0]["real_name"], &maskedName); err != nil {
		t.Fatalf("读 real_name 失败: %v", err)
	}
	if maskedName != "张*丰" {
		t.Fatalf("姓名应打码成 张*丰, got %q", maskedName)
	}

	// ===== 岗位列表 =====
	jobList := func(query string) (int64, []string) {
		t.Helper()
		rec := doWithToken(t, r, stuToken, http.MethodGet, "/api/jobs"+query, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("岗位列表 %s 应 200, got %d %s", query, rec.Code, rec.Body.String())
		}
		var env struct {
			Data struct {
				Total int64 `json:"total"`
				Items []struct {
					Title string `json:"title"`
				} `json:"items"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatalf("解析岗位列表 %s 失败: %v", query, err)
		}
		titles := make([]string, 0, len(env.Data.Items))
		for _, it := range env.Data.Items {
			titles = append(titles, it.Title)
		}
		return env.Data.Total, titles
	}

	// 7. 标题 + 描述都算命中面。
	if total, titles := jobList("?keyword=" + url.QueryEscape("叉车")); total != 2 {
		t.Fatalf("岗位关键词「叉车」应命中 2 条（1 条标题 + 1 条描述）, got total=%d %v", total, titles)
	}

	// 8. 与既有筛选 AND：position_id 不匹配时关键词命中也被 AND 掉。
	if total, _ := jobList("?position_id=" + strconv.Itoa(pos.PositionID+999) + "&keyword=" + url.QueryEscape("叉车")); total != 0 {
		t.Fatalf("position_id 不匹配时应 AND 成 0 条, got total=%d", total)
	}

	// 9. 不传 keyword 时行为不变：三条 open 职位都在。
	if total, _ := jobList(""); total != int64(len(jobs)) {
		t.Fatalf("不传 keyword 应返回全部 %d 条, got total=%d", len(jobs), total)
	}
}
