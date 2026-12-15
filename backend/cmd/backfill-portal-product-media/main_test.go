package main

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"gorm.io/gorm"

	"forklift-training/internal/filestore"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// fakeFiles 最小 MediaFiles 替身：只服务命令层的回填运行（对象走内存）。
type fakeFiles struct {
	stored  map[string][]byte
	failAll error
}

func (f *fakeFiles) SaveImage(content []byte, filename, subfolder string) (filestore.SavedFile, error) {
	if f.failAll != nil {
		return filestore.SavedFile{}, f.failAll
	}
	key := subfolder + "/" + filename + ".webp"
	f.stored[key] = append([]byte(nil), content...)
	return filestore.SavedFile{URL: "https://cdn.example.test/" + key, ContentType: "image/webp", Size: len(content), WebP: true}, nil
}

func (f *fakeFiles) Read(string) ([]byte, string, error) { return nil, "", errors.New("not used") }

func (f *fakeFiles) DeleteWithContext(context.Context, string) error { return nil }

func (f *fakeFiles) ListWithInfoWithContext(context.Context, string) ([]storage.FileInfo, error) {
	return nil, nil
}

func TestBackfillCommandDryRunDoesNotWrite(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&portalproduct.Media{}); err != nil {
		t.Fatal(err)
	}
	seedLegacyMedia(t, db)
	files := &fakeFiles{stored: map[string][]byte{}}
	svc := portalproduct.New(db, files)
	var out bytes.Buffer
	if code := run(context.Background(), svc, false, 10, &out); code != exitClean {
		t.Fatalf("dry-run exit = %d, out=%s", code, out.String())
	}
	if len(files.stored) != 0 {
		t.Fatalf("dry-run wrote %d objects", len(files.stored))
	}
	var pending int64
	if err := db.Model(&portalproduct.Media{}).Where("storage_url = ''").Count(&pending).Error; err != nil || pending != 1 {
		t.Fatalf("dry-run changed rows: %d %v", pending, err)
	}
	if !bytes.Contains(out.Bytes(), []byte("dry-run")) {
		t.Fatalf("out missing mode label: %s", out.String())
	}
}

func TestBackfillCommandWriteIsIdempotent(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&portalproduct.Media{}); err != nil {
		t.Fatal(err)
	}
	seedLegacyMedia(t, db)
	files := &fakeFiles{stored: map[string][]byte{}}
	svc := portalproduct.New(db, files)
	var out bytes.Buffer
	if code := run(context.Background(), svc, true, 10, &out); code != exitClean {
		t.Fatalf("write exit = %d, out=%s", code, out.String())
	}
	if len(files.stored) != 1 {
		t.Fatalf("stored %d objects, want 1", len(files.stored))
	}
	var row portalproduct.Media
	if err := db.First(&row).Error; err != nil {
		t.Fatal(err)
	}
	if row.StorageURL == "" || row.Type != "image/webp" || len(row.Content) == 0 {
		t.Fatalf("row after backfill: %+v", row)
	}
	// 重跑：已是对象态，跳过，不再上传。
	out.Reset()
	if code := run(context.Background(), svc, true, 10, &out); code != exitClean {
		t.Fatalf("rerun exit = %d", code)
	}
	if len(files.stored) != 1 {
		t.Fatalf("rerun uploaded again: %d", len(files.stored))
	}
}

func TestBackfillCommandReportsFailureExitCode(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&portalproduct.Media{}); err != nil {
		t.Fatal(err)
	}
	seedLegacyMedia(t, db)
	files := &fakeFiles{stored: map[string][]byte{}, failAll: errors.New("sidecar down")}
	svc := portalproduct.New(db, files)
	var out bytes.Buffer
	if code := run(context.Background(), svc, true, 10, &out); code != exitFailures {
		t.Fatalf("exit = %d, want %d, out=%s", code, exitFailures, out.String())
	}
	if !bytes.Contains(out.Bytes(), []byte("sidecar down")) {
		t.Fatalf("failure not in output: %s", out.String())
	}
}

func seedLegacyMedia(t *testing.T, db *gorm.DB) {
	t.Helper()
	row := portalproduct.Media{ID: "12121212-1212-4212-8212-121212121212", Type: "image/png",
		Content: []byte("legacy-png-bytes")}
	if err := db.Create(&row).Error; err != nil {
		t.Fatal(err)
	}
}
