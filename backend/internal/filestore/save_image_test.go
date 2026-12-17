package filestore

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"go.uber.org/zap"
)

func TestSaveImageCancellationStopsConversion(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer server.Close()
	defer close(release)
	st := &fileStoreMemStorage{}
	store := NewFileStore(server.URL, st, zap.NewNop())
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		_, err := store.SaveImageWithContext(ctx, []byte("image"), "upload.png", PortalProductImageDirPrefix)
		result <- err
	}()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("sidecar did not start")
	}
	cancel()
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) || len(st.savedKeys) > 0 {
			t.Fatal(err, st.savedKeys)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("sidecar request ignored cancellation")
	}
}

// TestSaveImageConvertsToWebP sidecar 返回 WEBP 时：URL 后缀改 .webp，ContentType/WebP/Size 如实回报。
func TestSaveImageConvertsToWebP(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/convert-image" {
			t.Errorf("sidecar 路径 = %q，期望 /convert-image", r.URL.Path)
		}
		_, _ = io.WriteString(w, `{"success":true,"status":"WEBP","data":"`+base64.StdEncoding.EncodeToString([]byte("webp-bytes"))+`"}`)
	}))
	defer server.Close()
	st := &fileStoreMemStorage{}
	store := NewFileStore(server.URL, st, zap.NewNop())
	saved, err := store.SaveImage([]byte("png-bytes"), "abc.png", PortalProductImageDirPrefix)
	if err != nil {
		t.Fatalf("SaveImage 失败: %v", err)
	}
	if saved.ContentType != "image/webp" || !saved.WebP || saved.Size != len("webp-bytes") {
		t.Fatalf("saved = %+v", saved)
	}
	if !strings.HasSuffix(saved.URL, ".webp") || !strings.Contains(saved.URL, PortalProductImageDirPrefix+"/") {
		t.Fatalf("URL = %q，期望 %s 下的 .webp", saved.URL, PortalProductImageDirPrefix)
	}
	if len(st.savedKeys) != 1 || !strings.HasPrefix(st.savedKeys[0], PortalProductImageDirPrefix+"/") {
		t.Fatalf("落盘 key = %v", st.savedKeys)
	}
}

// TestSaveImageKeepsOriginalWhenSidecarFallsBack sidecar 返回 ORIGINAL / 不可用时保留原格式与字节。
func TestSaveImageKeepsOriginalWhenSidecarFallsBack(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"success":true,"status":"ORIGINAL","data":""}`)
	}))
	defer server.Close()
	for _, baseURL := range []string{server.URL, ""} {
		st := &fileStoreMemStorage{}
		store := NewFileStore(baseURL, st, zap.NewNop())
		saved, err := store.SaveImage([]byte("png-bytes"), "abc.png", PortalProductImageDirPrefix)
		if err != nil {
			t.Fatalf("SaveImage 失败: %v", err)
		}
		if saved.ContentType != "image/png" || saved.WebP || saved.Size != len("png-bytes") {
			t.Fatalf("baseURL=%q saved = %+v", baseURL, saved)
		}
		if !strings.HasSuffix(saved.URL, ".png") {
			t.Fatalf("URL = %q，期望保留 .png", saved.URL)
		}
	}
}

// TestSaveImagePropagatesStorageFailure：对象存储写失败必须报错（调用方据此不落 DB 行）。
func TestSaveImagePropagatesStorageFailure(t *testing.T) {
	st := &fileStoreMemStorage{failSave: io.ErrUnexpectedEOF}
	store := NewFileStore("", st, zap.NewNop())
	if _, err := store.SaveImage([]byte("png-bytes"), "abc.png", PortalProductImageDirPrefix); err == nil {
		t.Fatal("storage failure swallowed")
	}
}
