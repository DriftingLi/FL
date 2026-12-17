package main

import (
	"bytes"
	"context"
	"testing"
	"time"

	"forklift-training/internal/filestore"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

type fakeStorageFiles struct {
	deleted []string
}

func (f *fakeStorageFiles) SaveImageWithContext(context.Context, []byte, string, string) (filestore.SavedFile, error) {
	return filestore.SavedFile{}, nil
}
func (f *fakeStorageFiles) Read(string) ([]byte, string, error) { return nil, "", nil }
func (f *fakeStorageFiles) DeleteWithContext(_ context.Context, url string) error {
	f.deleted = append(f.deleted, url)
	return nil
}
func (f *fakeStorageFiles) ListWithInfoWithContext(context.Context, string) ([]storage.FileInfo, error) {
	return nil, nil
}

func TestCleanupCommandDryRunAndWrite(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&portalproduct.Media{}, &portalproduct.Product{}); err != nil {
		t.Fatal(err)
	}
	// 未过期导入批次表由迁移建；测试内存库补一张空表，回收的引用集查询才不报缺表。
	if err := db.Exec("CREATE TABLE portal_product_imports (id varchar(64) PRIMARY KEY, actor integer NOT NULL, draft text NOT NULL, result text, expires_at datetime NOT NULL)").Error; err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-48 * time.Hour)
	media := portalproduct.Media{ID: "13131313-1313-4313-8313-131313131313", Type: "image/webp",
		StorageURL: "https://cdn.example.test/images/portal-products/orphan.webp", ByteSize: 10, CreatedAt: old}
	if err := db.Create(&media).Error; err != nil {
		t.Fatal(err)
	}
	// 引用集非空：另建一条有 URL 的行（被忽略也可），避免「空引用集」闸拦掉前缀差集；
	// 但本行自身就是孤儿，引用集里只有它时它不算被引用。
	files := &fakeStorageFiles{}
	svc := portalproduct.New(db, files)
	var out bytes.Buffer
	if code := run(context.Background(), svc, false, &out); code != exitClean {
		t.Fatalf("dry-run exit = %d, out=%s", code, out.String())
	}
	if len(files.deleted) != 0 {
		t.Fatalf("dry-run deleted %d objects", len(files.deleted))
	}
	if !bytes.Contains(out.Bytes(), []byte("dry-run")) {
		t.Fatalf("out missing dry-run label: %s", out.String())
	}
	var count int64
	if err := db.Model(&portalproduct.Media{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("dry-run mutated rows: %d %v", count, err)
	}
	out.Reset()
	if code := run(context.Background(), svc, true, &out); code != exitClean {
		t.Fatalf("write exit = %d, out=%s", code, out.String())
	}
	if err := db.Model(&portalproduct.Media{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("write left rows: %d %v", count, err)
	}
}
