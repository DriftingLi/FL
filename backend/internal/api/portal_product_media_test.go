package api

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/gin-gonic/gin"

	"forklift-training/internal/config"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// portalMediaTestRouter 构一个带本地临时存储的完整装配根，并把产品相关的四张表建好。
func portalMediaTestRouter(t *testing.T) (*Deps, *gin.Engine, string) {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&portalproduct.Product{}, &portalproduct.Media{}); err != nil {
		t.Fatal(err)
	}
	// 导入批次与译文表由迁移建；测试内存库用最小 DDL 补上（字段与 000094/000096 同形）。
	for _, ddl := range []string{
		"CREATE TABLE portal_product_imports (id varchar(64) PRIMARY KEY, actor integer NOT NULL, draft jsonb NOT NULL, result jsonb, expires_at datetime NOT NULL)",
		"CREATE TABLE portal_product_translations (code varchar(64) PRIMARY KEY, status text NOT NULL, reason text NOT NULL DEFAULT '', attempts integer NOT NULL DEFAULT 0, ready_at datetime NOT NULL, lease text NOT NULL DEFAULT '', generated jsonb, targets jsonb, accepted jsonb)",
	} {
		if err := db.Exec(ddl).Error; err != nil {
			t.Fatal(err)
		}
	}
	counter, err := os.ReadFile("../../migrations/000095_portal_product_number_counter.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(string(counter)).Error; err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{JWTSecretKey: "portal-media-test", AuthCookie: config.AuthCookieConfig{Name: "hrwai_token"}}
	deps := newContractDepsWithStorage(t, db, cfg, storage.NewLocalStorage(t.TempDir()))
	admin := testutil.SeedAdmin(t, db, "portal-media-admin", "x")
	token, err := deps.Session.Issue(admin.AdminID, admin.Username, "admin")
	if err != nil {
		t.Fatal(err)
	}
	return deps, NewRouter(deps), token
}

func portalTestPNG(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 3, 3))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func portalUploadImage(t *testing.T, router *gin.Engine, token string) string {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", "cover.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(portalTestPNG(t)); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/admin/portal-products/images", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	var payload struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(adminData(t, rec, http.StatusOK), &payload); err != nil || payload.ID == "" {
		t.Fatalf("upload image: %v", err)
	}
	return payload.ID
}

func TestPortalProductDeleteHTTP(t *testing.T) {
	deps, router, token := portalMediaTestRouter(t)
	const path = "/api/admin/portal-products"
	imageID := portalUploadImage(t, router, token)
	adminData(t, doWithToken(t, router, token, http.MethodPost, path, map[string]any{
		"code":  "http-delete",
		"draft": map[string]any{"category": "large-forklifts", "name_zh": "HTTP 删除", "cover": imageID},
	}), http.StatusOK)
	adminData(t, doWithToken(t, router, token, http.MethodPut, path+"/publication", map[string]any{
		"products": []map[string]any{{"code": "http-delete", "version": 1}}, "publish": true,
	}), http.StatusOK)
	adminData(t, doWithToken(t, router, "", http.MethodGet, "/api/portal/products/http-delete", nil), http.StatusOK)
	// 公开图片：302 到对象 URL（本地存储形态为 /static/uploads/...），不是从 PG 读字节。
	publicReq := httptest.NewRequest(http.MethodGet, "/api/portal/product-images/"+imageID, nil)
	publicRec := httptest.NewRecorder()
	router.ServeHTTP(publicRec, publicReq)
	if publicRec.Code != http.StatusFound {
		t.Fatalf("public image status = %d, want 302 (body=%s)", publicRec.Code, publicRec.Body.String())
	}
	location := publicRec.Header().Get("Location")
	if !bytes.Contains([]byte(location), []byte("/static/uploads/")) {
		t.Fatalf("public image Location = %q, want local upload path", location)
	}
	// 后台预览：由后端读对象流回（不重定向，草稿图不借 CDN 暴露）。
	privateReq := httptest.NewRequest(http.MethodGet, "/api/admin/portal-products/images/"+imageID, nil)
	privateReq.Header.Set("Authorization", "Bearer "+token)
	privateRec := httptest.NewRecorder()
	router.ServeHTTP(privateRec, privateReq)
	if privateRec.Code != http.StatusOK || !bytes.Equal(privateRec.Body.Bytes(), portalTestPNG(t)) {
		t.Fatalf("private image status=%d len=%d", privateRec.Code, privateRec.Body.Len())
	}
	// 缺版本号 400；过期版本 409。
	if rec := doWithToken(t, router, token, http.MethodDelete, path+"/http-delete", nil); rec.Code != http.StatusBadRequest {
		t.Fatalf("delete without version = %d, want 400", rec.Code)
	}
	if rec := doWithToken(t, router, token, http.MethodDelete, path+"/http-delete?version=9", nil); rec.Code != http.StatusConflict {
		t.Fatalf("stale delete = %d, want 409", rec.Code)
	}
	adminData(t, doWithToken(t, router, token, http.MethodDelete, path+"/http-delete?version=2", nil), http.StatusOK)
	if rec := doWithToken(t, router, "", http.MethodGet, "/api/portal/products/http-delete", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("deleted product still public: %d", rec.Code)
	}
	publicAfter := httptest.NewRecorder()
	router.ServeHTTP(publicAfter, httptest.NewRequest(http.MethodGet, "/api/portal/product-images/"+imageID, nil))
	if publicAfter.Code != http.StatusNotFound {
		t.Fatalf("deleted product cover still public: %d", publicAfter.Code)
	}
	if rec := doWithToken(t, router, token, http.MethodDelete, path+"/http-delete?version=2", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("second delete = %d, want 404", rec.Code)
	}

	// 未带能力的管理员不能删除。
	plainRole := grantCapabilityRole(t, router, token, "产品删除权限角色", "featured.manage")
	plainToken := adminWithRole(t, router, deps.Session, token, "portal_delete_plain", plainRole)
	if rec := doWithToken(t, router, plainToken, http.MethodDelete, path+"/http-delete?version=2", nil); rec.Code != http.StatusForbidden {
		t.Fatalf("delete without product capability = %d, want 403", rec.Code)
	}
}
