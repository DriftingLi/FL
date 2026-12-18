package api

import (
	"net/http"
	"os"
	"strconv"
	"testing"
	"time"

	"forklift-training/internal/config"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/security"
	"forklift-training/internal/testutil"
)

func TestPortalProductPermission(t *testing.T) {
	cfg := &config.Config{JWTSecretKey: "portal-product-permission", AuthCookie: config.AuthCookieConfig{Name: "hrwai_token"}}
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&portalproduct.Product{}); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{"000096_portal_product_translations.up.sql", "000099_portal_translation_fields.up.sql", "000103_portal_translation_accepted.up.sql"} {
		sql, err := os.ReadFile("../../migrations/" + file)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Exec(string(sql)).Error; err != nil {
			t.Fatal(err)
		}
	}
	router := NewRouter(newContractDeps(t, db, cfg))
	session := security.NewSession(cfg.JWTSecretKey, time.Hour, security.CookieConfig{})
	super := testutil.SeedAdmin(t, db, "product-super", "x")
	superToken, err := session.Issue(super.AdminID, super.Username, "admin")
	if err != nil {
		t.Fatal(err)
	}
	plainRole := grantCapabilityRole(t, router, superToken, "产品权限测试普通角色", "featured.manage")
	plainToken := adminWithRole(t, router, session, superToken, "product_plain", plainRole)
	roleName := "产品权限测试运营角色"
	productRole := grantCapabilityRole(t, router, superToken, roleName, "portal_product.manage")
	productToken := adminWithRole(t, router, session, superToken, "product_manager", productRole)

	const path = "/api/admin/portal-products"
	for _, operation := range []struct{ method, path string }{
		{http.MethodGet, path},
		{http.MethodPost, path},
		{http.MethodPut, path + "/publication"},
		{http.MethodPost, path + "/images"},
		{http.MethodGet, path + "/images/00000000-0000-0000-0000-000000000001"},
		{http.MethodPost, path + "/import/preview"},
		{http.MethodPost, path + "/import/confirm"},
		{http.MethodPost, path + "/permission-test/translation"},
		{http.MethodPost, path + "/permission-test/translation/retry"},
		{http.MethodDelete, path + "/permission-test?version=1"},
	} {
		rec := doWithToken(t, router, plainToken, operation.method, operation.path, nil)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s %s allowed without product capability: %d", operation.method, operation.path, rec.Code)
		}
	}
	product := map[string]any{"code": "permission-test", "draft": map[string]any{"category": "large-forklifts", "name_zh": "权限测试"}}
	adminData(t, doWithToken(t, router, productToken, http.MethodPost, path, product), http.StatusOK)
	adminData(t, doWithToken(t, router, "", http.MethodGet, "/api/portal/products?category=large-forklifts", nil), http.StatusOK)

	adminData(t, doWithToken(t, router, superToken, http.MethodPut, "/api/admin/roles/"+strconv.Itoa(productRole),
		map[string]any{"name": roleName, "capabilities": []string{"featured.manage"}}), http.StatusOK)
	// A fresh resolver represents the effective capability set after the shared role cache expires.
	fresh := NewRouter(newContractDeps(t, db, cfg))
	if rec := doWithToken(t, fresh, productToken, http.MethodGet, path, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("revoked product permission still allowed: %d", rec.Code)
	}
}
