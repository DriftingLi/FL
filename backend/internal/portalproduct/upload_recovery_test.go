package portalproduct

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"forklift-training/internal/filestore"
	"forklift-training/internal/testutil"
)

type cancelMediaStore struct {
	*fakeMediaFiles
	cancel context.CancelFunc
}

type deadlineWriter struct {
	*httptest.ResponseRecorder
	read, write time.Time
}

func (w *deadlineWriter) SetReadDeadline(d time.Time) error  { w.read = d; return nil }
func (w *deadlineWriter) SetWriteDeadline(d time.Time) error { w.write = d; return nil }

func TestUploadDeadlines(t *testing.T) {
	for _, tc := range []struct {
		path     string
		duration time.Duration
	}{
		{"/images", 5 * time.Minute}, {"/preview", 15 * time.Minute},
	} {
		w := &deadlineWriter{ResponseRecorder: httptest.NewRecorder()}
		h := handler{previews: make(chan struct{}, 1)}
		router := gin.New()
		router.POST("/images", h.upload)
		router.POST("/preview", h.preview)
		start := time.Now()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, tc.path, nil))
		if w.read.Before(start.Add(tc.duration)) || w.write.Before(w.read.Add(30*time.Second)) {
			t.Fatal(tc.path, w.read, w.write)
		}
	}
}

func (f cancelMediaStore) SaveImageWithContext(ctx context.Context, content []byte, name, prefix string) (filestore.SavedFile, error) {
	saved, err := f.fakeMediaFiles.SaveImageWithContext(ctx, content, name, prefix)
	f.cancel()
	return saved, err
}

func (f cancelMediaStore) DeleteWithContext(ctx context.Context, url string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if _, ok := ctx.Deadline(); !ok {
		return errors.New("cleanup must be bounded")
	}
	return f.fakeMediaFiles.DeleteWithContext(ctx, url)
}

func TestUploadCancellationCleansStoredImages(t *testing.T) {
	for _, batch := range []bool{false, true} {
		ctx, cancel := context.WithCancel(t.Context())
		files := cancelMediaStore{newFakeMediaFiles(), cancel}
		db := testutil.NewMemoryDB(t)
		if err := db.AutoMigrate(&Media{}, &importBatch{}); err != nil {
			t.Fatal(err)
		}
		service := New(db, files)
		content := productTestImage(t)
		var err error
		if batch {
			images := map[string]pendingMedia{}
			for i := range 7 {
				item, e := newMedia(ctx, content)
				if e != nil {
					t.Fatal(e)
				}
				images[fmt.Sprint(i)] = item
			}
			err = service.persistPreview(ctx, images, &importBatch{})
		} else {
			_, err = service.Upload(ctx, content)
		}
		cancel()
		if !errors.Is(err, context.Canceled) || len(files.saved) == 0 || len(files.saved) > importWorkers || len(files.objects) != 0 {
			t.Fatalf("batch=%v err=%v stored=%d remaining=%d", batch, err, len(files.saved), len(files.objects))
		}
		var n int64
		if err := db.Model(&Media{}).Count(&n).Error; err != nil || n != 0 {
			t.Fatal(err, n)
		}
	}
}

func TestUploadRejectsTruncatedImages(t *testing.T) {
	store := newFakeMediaFiles()
	s := New(testutil.NewMemoryDB(t), store)
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, image.NewRGBA(image.Rect(0, 0, 32, 32)), nil); err != nil {
		t.Fatal(err)
	}
	for _, data := range [][]byte{productTestImage(t)[:33], jpg.Bytes()[:jpg.Len()-8]} {
		if _, _, err := image.DecodeConfig(bytes.NewReader(data)); err != nil {
			t.Fatalf("fixture must have a readable header: %v", err)
		}
		var invalid InputError
		if _, err := s.Upload(t.Context(), data); !errors.As(err, &invalid) || len(store.saved) != 0 {
			t.Fatalf("damaged image stored: %v", err)
		}
	}
}

func TestPreviewRollbackOnDatabaseError(t *testing.T) {
	store := newFakeMediaFiles()
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Media{}); err != nil {
		t.Fatal(err)
	}
	item, err := newMedia(t.Context(), productTestImage(t))
	if err != nil {
		t.Fatal(err)
	}
	batch := importBatch{ID: "test"}
	if err = New(db, store).persistPreview(t.Context(), map[string]pendingMedia{"cover": item}, &batch); err == nil || len(store.saved) != 1 || len(store.objects) != 0 || time.Until(batch.ExpiresAt) < 29*time.Minute {
		t.Fatal(err, store.saved, store.objects)
	}
	var n int64
	if err := db.Model(&Media{}).Count(&n).Error; err != nil || n != 0 {
		t.Fatal(err, n)
	}
}
