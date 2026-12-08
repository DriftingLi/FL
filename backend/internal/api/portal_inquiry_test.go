package api

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"forklift-training/internal/testutil"
)

type inquiryMailerSpy struct {
	to, subject, body string
	calls             int
	err               error
}

func (m *inquiryMailerSpy) Send(to, subject, body string) error {
	m.to, m.subject, m.body = to, subject, body
	m.calls++
	return m.err
}

func TestPortalInquiry(t *testing.T) {
	testutil.SetTestGinMode()
	const valid = `{"name":" 王女士 ","contact":" wx-example ","message":" 咨询电动叉车 ","to":"other@example.com"}`
	mailer := &inquiryMailerSpy{}
	router := gin.New()
	registerPortalInquiry(router.Group("/api"), mailer, zap.NewNop())

	post := func(router *gin.Engine, payload string, wantStatus int) *httptest.ResponseRecorder {
		t.Helper()
		request := httptest.NewRequest(http.MethodPost, "/api/portal/inquiries", strings.NewReader(payload))
		request.Header.Set("Content-Type", "application/json")
		result := httptest.NewRecorder()
		router.ServeHTTP(result, request)
		if result.Code != wantStatus {
			t.Fatalf("status = %d, want %d, body = %s", result.Code, wantStatus, result.Body)
		}
		return result
	}

	post(router, `{"name":" ","contact":"example","message":"request"}`, http.StatusBadRequest)
	post(router, `{"name":"王女士","contact":"example","message":"`+strings.Repeat("字", 2001)+`"}`, http.StatusBadRequest)
	post(router, strings.Repeat("x", 16<<10+1), http.StatusRequestEntityTooLarge)
	if mailer.calls != 0 {
		t.Fatal("invalid submissions must not send mail")
	}
	result := post(router, valid, http.StatusOK)
	if !strings.Contains(result.Body.String(), `"sent":true`) ||
		mailer.to != "HRWAI001@aidataexp.com" || mailer.subject == "" ||
		mailer.body != "称呼：王女士\n联系方式：wx-example\n\n需求：\n咨询电动叉车" {
		t.Fatalf("unexpected response or mail: %s, %+v", result.Body, mailer)
	}

	mailer.err = errors.New("private SMTP detail")
	result = post(router, valid, http.StatusBadGateway)
	if strings.Contains(result.Body.String(), mailer.err.Error()) {
		t.Fatalf("SMTP error leaked in response: %s", result.Body)
	}
	mailer.err = nil
	post(router, valid, http.StatusOK)
	post(router, valid, http.StatusTooManyRequests)
	if mailer.calls != 3 {
		t.Fatalf("expected three mail attempts, got %d", mailer.calls)
	}

	disabled := gin.New()
	registerPortalInquiry(disabled.Group("/api"), nil, zap.NewNop())
	post(disabled, valid, http.StatusServiceUnavailable)
}
