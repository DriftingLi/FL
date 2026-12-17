package portalproduct

import (
	"context"
	"errors"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"forklift-training/internal/filestore"
	"forklift-training/internal/storage"
)

// fakeMediaFiles 内存 MediaFiles 替身：可模拟 WebP 转换、保存/删除/读失败、按前缀列举与对象时间。
type fakeMediaFiles struct {
	mu         sync.Mutex
	objects    map[string][]byte
	mime       map[string]string
	modified   map[string]time.Time
	saved      []string
	deleted    []string
	convert    bool // true: SaveImage 模拟 sidecar 把字节换成 WebP 字节
	failSave   error
	failDelete error
	failRead   error
	failList   error
	listCalls  int
}

func newFakeMediaFiles() *fakeMediaFiles {
	return &fakeMediaFiles{objects: map[string][]byte{}, mime: map[string]string{}, modified: map[string]time.Time{}}
}

func (f *fakeMediaFiles) SaveImageWithContext(ctx context.Context, content []byte, filename, subfolder string) (filestore.SavedFile, error) {
	if err := ctx.Err(); err != nil {
		return filestore.SavedFile{}, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failSave != nil {
		return filestore.SavedFile{}, f.failSave
	}
	ext := filepath.Ext(filename)
	base := strings.TrimSuffix(filename, ext)
	mime := "image/png"
	payload := append([]byte(nil), content...)
	if lower := strings.ToLower(filename); strings.HasSuffix(lower, ".jpg") || strings.HasSuffix(lower, ".jpeg") {
		mime = "image/jpeg"
	}
	if f.convert {
		payload = []byte("webp:" + base)
		mime = "image/webp"
		ext = ".webp"
	}
	key := subfolder + "/" + base + ext
	url := "https://cdn.example.test/" + key
	f.objects[key] = payload
	f.mime[key] = mime
	f.modified[key] = time.Now()
	f.saved = append(f.saved, url)
	return filestore.SavedFile{URL: url, ContentType: mime, Size: len(payload), WebP: f.convert}, nil
}

func (f *fakeMediaFiles) objectKey(fileURL string) string {
	u, err := url.Parse(fileURL)
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(u.Path, "/")
}

func (f *fakeMediaFiles) Read(fileURL string) ([]byte, string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failRead != nil {
		return nil, "", f.failRead
	}
	key := f.objectKey(fileURL)
	content, ok := f.objects[key]
	if !ok {
		return nil, "", errors.New("object not found")
	}
	return append([]byte(nil), content...), f.mime[key], nil
}

func (f *fakeMediaFiles) DeleteWithContext(_ context.Context, fileURL string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failDelete != nil {
		return f.failDelete
	}
	key := f.objectKey(fileURL)
	delete(f.objects, key)
	delete(f.mime, key)
	delete(f.modified, key)
	f.deleted = append(f.deleted, fileURL)
	return nil
}

func (f *fakeMediaFiles) ListWithInfoWithContext(_ context.Context, prefix string) ([]storage.FileInfo, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listCalls++
	if f.failList != nil {
		return nil, f.failList
	}
	infos := make([]storage.FileInfo, 0, len(f.objects))
	for key := range f.objects {
		if !strings.HasPrefix(key, prefix+"/") {
			continue
		}
		infos = append(infos, storage.FileInfo{URL: "https://cdn.example.test/" + key, LastModified: f.modified[key]})
	}
	return infos, nil
}

func (f *fakeMediaFiles) has(fileURL string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.objects[f.objectKey(fileURL)]
	return ok
}

func (f *fakeMediaFiles) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.objects)
}

func (f *fakeMediaFiles) addObject(fileURL string, at time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	key := f.objectKey(fileURL)
	f.objects[key] = []byte("orphan")
	f.mime[key] = "image/webp"
	f.modified[key] = at
}

func (f *fakeMediaFiles) setModified(fileURL string, at time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.modified[f.objectKey(fileURL)] = at
}

// newTestService 带内存对象存储替身（上传走对象存储形态）。
func newTestService(t *testing.T, db *gorm.DB) *Service {
	t.Helper()
	return New(db, newFakeMediaFiles())
}
