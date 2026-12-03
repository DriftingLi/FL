// 契约测（ADR-0062 票9）：不存在的 AI 配置必须回具名业务语义，
// 而不是把驱动原文经「更新失败: 」前缀送进中文界面（旧形状 = errStatusAllPrefix(500) +
// service 返回裸 gorm.ErrRecordNotFound）。
package api

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/config"
	"forklift-training/internal/model"
	"forklift-training/internal/security"
	"forklift-training/internal/testutil"
)

func TestUpdateMissingAIConfigRenders404(t *testing.T) {
	t.Parallel()
	testutil.SetTestGinMode()
	db := testutil.NewMemoryDB(t)
	cfg := &config.Config{
		JWTSecretKey:    "ai-config-404-secret",
		JWTExpiresHours: 2,
		AuthCookie:      config.AuthCookieConfig{Name: "hrwai_token"},
	}
	r := NewRouter(newContractDeps(t, db, cfg))
	admin := testutil.SeedAdmin(t, db, "aiConfig404Admin", "x")
	token, err := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{Name: cfg.AuthCookie.Name}).
		Issue(admin.AdminID, admin.Username, "admin")
	if err != nil {
		t.Fatalf("签发 token 失败: %v", err)
	}

	rec := doWithToken(t, r, token, http.MethodPut, "/api/admin/ai-configs/999999", map[string]any{
		"name": "改个不存在的配置", "base_url": "https://api.example.com", "model": "deepseek-chat",
	})
	body := rec.Body.String()
	if rec.Code != http.StatusNotFound {
		t.Fatalf("更新不存在的 AI 配置应 404, got %d %s", rec.Code, body)
	}
	if strings.Contains(body, "record not found") || strings.Contains(body, "gorm") {
		t.Fatalf("响应不得携带驱动原文: %s", body)
	}
	if strings.Contains(body, "更新失败") {
		t.Fatalf("改判后不应再走「更新失败: 」前缀: %s", body)
	}
	// 文案必须是具名业务语义（与 service 哨兵同源）
	if !strings.Contains(body, aiassistant.ErrAIConfigNotFound.Error()) {
		t.Fatalf("响应文案应为「%s」: %s", aiassistant.ErrAIConfigNotFound.Error(), body)
	}
}

func TestAIConfigReasoningEffortAcceptsDefaultAndPreservesOmittedUpdate(t *testing.T) {
	t.Parallel()
	testutil.SetTestGinMode()
	db := testutil.NewMemoryDB(t)
	cfg := &config.Config{
		SecretKey:       "ai-reasoning-test-key",
		JWTSecretKey:    "ai-reasoning-test-jwt",
		JWTExpiresHours: 2,
		AuthCookie:      config.AuthCookieConfig{Name: "hrwai_token"},
	}
	r := NewRouter(newContractDeps(t, db, cfg))
	admin := testutil.SeedAdmin(t, db, "aiReasoningAdmin", "x")
	token, err := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{Name: cfg.AuthCookie.Name}).
		Issue(admin.AdminID, admin.Username, "admin")
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/admin/ai-configs"
	payload := map[string]any{"name": "估值测试配置", "base_url": "https://api.example.com", "model": "deepseek-flash", "api_key": "test-key"}
	assertRequest := func(method, url string, body any, wantStatus int) {
		t.Helper()
		res := doWithToken(t, r, token, method, url, body)
		if res.Code != wantStatus {
			t.Fatalf("%s %s: status=%d, want=%d: %s", method, url, res.Code, wantStatus, res.Body)
		}
	}
	var row model.AIConfig
	assertStoredEffort := func(want aiassistant.ReasoningEffort) {
		t.Helper()
		if err := db.Where("name = ?", payload["name"]).First(&row).Error; err != nil || row.ReasoningEffort != string(want) {
			t.Fatalf("档位=%q, 预期=%q, err=%v", row.ReasoningEffort, want, err)
		}
	}
	assertRequest(http.MethodPost, path, payload, http.StatusOK)
	assertStoredEffort(aiassistant.ReasoningDefault)
	updatePath := fmt.Sprintf("%s/%d", path, row.ID)
	delete(payload, "api_key")
	payload["reasoning_effort"] = "none"
	assertRequest(http.MethodPut, updatePath, payload, http.StatusOK)
	delete(payload, "reasoning_effort")
	assertRequest(http.MethodPut, updatePath, payload, http.StatusOK)
	assertStoredEffort(aiassistant.ReasoningNone)
	payload["reasoning_effort"] = "unrecognized"
	assertRequest(http.MethodPut, updatePath, payload, http.StatusBadRequest)
	list := doWithToken(t, r, token, http.MethodGet, path, nil)
	if list.Code != http.StatusOK || !strings.Contains(list.Body.String(), `"reasoning_effort":"none"`) {
		t.Fatalf("列表应回显保存的档位: %d %s", list.Code, list.Body)
	}
}

// TestAIConfigTemperatureThreeStates 钉住温度的三种入参语义（缺省 / 设值 / 显式 null 清空）。
//
// 为什么是三条而不是「能存能读」：temperature 用两级指针实现，`*float64` 做不出「没传这个键」
// 与「传了 null」的区分。区分一旦丢掉，管理员就没法把配置改回「跟随服务商默认」——只能改成
// 某个具体数（比如 0），而那与「不设」在上游是两种行为（0 是确定性采样）。这条用例就是为了
// 防止有人把两级指针「简化」成一级。
func TestAIConfigTemperatureThreeStates(t *testing.T) {
	t.Parallel()
	testutil.SetTestGinMode()
	db := testutil.NewMemoryDB(t)
	cfg := &config.Config{
		SecretKey:       "ai-temperature-test-key",
		JWTSecretKey:    "ai-temperature-test-jwt",
		JWTExpiresHours: 2,
		AuthCookie:      config.AuthCookieConfig{Name: "hrwai_token"},
	}
	r := NewRouter(newContractDeps(t, db, cfg))
	admin := testutil.SeedAdmin(t, db, "aiTemperatureAdmin", "x")
	token, err := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{Name: cfg.AuthCookie.Name}).
		Issue(admin.AdminID, admin.Username, "admin")
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/admin/ai-configs"
	name := "温度三态配置"
	payload := map[string]any{
		"name": name, "base_url": "https://api.example.com", "model": "deepseek-flash",
		"api_key": "test-key", "temperature": 0.7,
	}
	assertStatus := func(method, url string, body any, want int) {
		t.Helper()
		if res := doWithToken(t, r, token, method, url, body); res.Code != want {
			t.Fatalf("%s %s: status=%d, want=%d: %s", method, url, res.Code, want, res.Body)
		}
	}
	readStored := func() *float64 {
		t.Helper()
		var row model.AIConfig
		if err := db.Where("name = ?", name).First(&row).Error; err != nil {
			t.Fatalf("读取配置失败: %v", err)
		}
		return row.Temperature
	}

	// ① 设值：新建即落库。
	assertStatus(http.MethodPost, path, payload, http.StatusOK)
	got := readStored()
	if got == nil || *got != 0.7 {
		t.Fatalf("新建后 temperature = %v, want 0.7", got)
	}

	var row model.AIConfig
	if err := db.Where("name = ?", name).First(&row).Error; err != nil {
		t.Fatal(err)
	}
	updatePath := fmt.Sprintf("%s/%d", path, row.ID)
	delete(payload, "api_key")

	// ② 缺省：不带这个键 ⇒ 不改（仍是 0.7）。
	delete(payload, "temperature")
	assertStatus(http.MethodPut, updatePath, payload, http.StatusOK)
	if got := readStored(); got == nil || *got != 0.7 {
		t.Fatalf("省略 temperature 应保留原值 0.7，got %v", got)
	}

	// ③ 显式 null ⇒ 清空回上游默认。
	payload["temperature"] = nil
	assertStatus(http.MethodPut, updatePath, payload, http.StatusOK)
	if got := readStored(); got != nil {
		t.Fatalf("显式 null 应清空为 NULL，got %v", *got)
	}

	// ③ 的反向：清空之后仍可以再设回来（证明不是单向门）。
	payload["temperature"] = 1.2
	assertStatus(http.MethodPut, updatePath, payload, http.StatusOK)
	if got := readStored(); got == nil || *got != 1.2 {
		t.Fatalf("清空后应能重新设值 1.2，got %v", got)
	}

	// ④ 越界两侧都判 400。
	for _, bad := range []float64{-0.1, 2.1, 3} {
		payload["temperature"] = bad
		assertStatus(http.MethodPut, updatePath, payload, http.StatusBadRequest)
	}

	// ⑤ 列表回显：设值后响应里带这个数。
	list := doWithToken(t, r, token, http.MethodGet, path, nil)
	if list.Code != http.StatusOK || !strings.Contains(list.Body.String(), `"temperature":1.2`) {
		t.Fatalf("列表应回显 temperature: %d %s", list.Code, list.Body)
	}
}
