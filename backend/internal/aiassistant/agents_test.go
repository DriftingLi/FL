package aiassistant

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"forklift-training/internal/security"
	"forklift-training/internal/testutil"
)

func TestAgentChatAndUploadRequireLogin(t *testing.T) {
	testutil.SetTestGinMode()
	r := gin.New()
	session := security.NewSession("test-agent-session", time.Hour, security.CookieConfig{})
	RegisterRoutes(r.Group("/api"), session, nil, nil, nil)
	for _, path := range []string{"/chat", "/upload-image"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/ai-assistant"+path, nil))
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s status = %d, want 401", path, w.Code)
		}
	}
}

func TestAgentPostgresSessionIsolation(t *testing.T) {
	f := newChatFixtureOn(t, testutil.NewPostgresDB(t))
	ctx := context.Background()
	owner := testutil.SeedStudent(t, f.db, "agent-owner", "test").ID
	other := testutil.SeedStudent(t, f.db, "agent-other", "test").ID
	session, err := f.svc.CreateSession(ctx, owner, "", "", "", "general")
	if err != nil {
		t.Fatal(err)
	}
	list, err := f.svc.ListSessions(ctx, owner, "", "general")
	if err != nil || len(list) != 1 || list[0].ID != session.ID {
		t.Fatalf("general sessions = %v, %v", list, err)
	}
	for _, agent := range []string{"", "valuation", "diagnosis"} {
		list, err = f.svc.ListSessions(ctx, owner, WorkspaceSessionKey, agent)
		if err != nil || len(list) != 0 {
			t.Fatalf("%q sessions = %v, %v", agent, list, err)
		}
		if _, err = f.svc.scopedSession(ctx, owner, session.ID, agent); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("%q scope accepted foreign agent session: %v", agent, err)
		}
	}
	req := StreamChatReq{AgentKey: "general", SessionID: session.ID, FeatureKey: FeatureDrawingRecognition}
	if err = f.svc.validateAgentTurn(ctx, owner, req); err != nil {
		t.Fatal(err)
	}
	if err = f.svc.validateAgentTurn(ctx, other, req); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("foreign account accepted: %v", err)
	}
	req.FeatureKey = FeatureFaultDiagnosis
	if err = f.svc.validateAgentTurn(ctx, owner, req); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("foreign feature accepted: %v", err)
	}
}
