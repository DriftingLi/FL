package portalshowcase

import (
	"forklift-training/internal/testutil"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRetiredSolutions(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Entry{}, &Relation{}, &Asset{}); err != nil {
		t.Fatal(err)
	}
	s := New(db, nil, t.TempDir())
	ctx := t.Context()
	d := Content{Slug: "roads", Type: "delivery"}
	if err := validate(Entry{Kind: "solution", Draft: d}, false); err == nil {
		t.Fatal("accepted solution")
	}
	now := time.Now()
	old := Entry{Kind: "solution", Code: "legacy", Draft: d, Live: &d, PublishedAt: &now}
	if err := db.Create(&old).Error; err != nil {
		t.Fatal(err)
	}
	if rows, err := s.entries(ctx, ""); err != nil || len(rows) != 0 {
		t.Fatalf("admin rows %v, error %v", rows, err)
	}
	if rows, err := s.public(ctx, "", "", "", nil); err != nil || len(rows.Items) != 0 {
		t.Fatalf("public rows %v, error %v", rows, err)
	}
}

func TestLifecycle(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(db.AutoMigrate(&Entry{}, &Asset{}, &Industry{}, &Relation{}, &Job{}, &Translation{}, &Variant{}))
	s := New(db, nil, t.TempDir())
	a := Asset{ID: "test", Auth: "pending", State: "ready", Version: 1}
	check(db.Create(&a).Error)
	path := filepath.Join(s.root, "fixture")
	check(os.WriteFile(path, []byte("test"), 0600))
	for _, n := range []string{"thumb.jpg", "detail.jpg", "hd.jpg"} {
		check(db.Create(&Variant{a.ID, n, path}).Error)
	}
	e, err := s.save(ctx, Entry{Kind: "case", Draft: Content{Type: "delivery", Cover: a.ID, Slug: "test", Blocks: []Block{{ID: "1", Type: "image", Media: []string{a.ID}}}, Languages: map[string]Language{"zh": {Copy: Copy{Title: "测试"}}}}})
	check(err)
	act := func(op string, v int) error {
		return s.act(ctx, op, Action{Change: Change{e.Code, v}, Publish: true, Verified: true, Confirm: true})
	}
	check(act("verification", 1))
	if act("publication", 2) == nil {
		t.Fatal("pending media published")
	}
	a.Auth = "public"
	a.Notes = "test"
	check(s.updateAsset(ctx, a.ID, "authorization", a))
	if _, err := s.file(ctx, a.ID, "thumb.jpg", false); err == nil {
		t.Fatal("draft leaked")
	}
	check(act("publication", 2))
	if act("publication", 2) == nil {
		t.Fatal("stale publication")
	}
	l, err := s.public(ctx, "case", "", "", nil)
	check(err)
	if len(l.Items) != 1 {
		t.Fatal(l)
	}
	a.Auth = "revoked"
	a.Version++
	check(s.updateAsset(ctx, a.ID, "authorization", a))
	l, err = s.public(ctx, "case", "", "", nil)
	check(err)
	if len(l.Items) != 0 {
		t.Fatal("revoked media")
	}
}
func TestLocalMedia(t *testing.T) {
	path := os.Getenv("SHOWCASE_TEST_VIDEO")
	if path == "" {
		t.Skip("local fixture")
	}
	db := testutil.NewMemoryDB(t)
	ctx := t.Context()
	if err := db.AutoMigrate(&Asset{}, &Job{}, &Variant{}); err != nil {
		t.Fatal(err)
	}
	s := New(db, nil, t.TempDir())
	var id string
	for range 2 {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		a, err := s.upload(ctx, f, "video.mp4", "local")
		f.Close()
		if err != nil || id != "" && a.ID != id {
			t.Fatal(err)
		}
		id = a.ID
	}
	if err := s.RunMedia(ctx); err != nil {
		t.Fatal(err)
	}
	f, err := s.file(ctx, id, "play.mp4", true)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	data, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", f.Name()).Output()
	if err != nil || strings.TrimSpace(string(data)) != "h264" {
		t.Fatal(string(data), err)
	}
	t.Log("muted H264", time.Now())
}
