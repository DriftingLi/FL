package portalshowcase

import (
	"context"
	"errors"
	"fmt"
	"forklift-training/internal/storage"
	"github.com/google/uuid"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const chunkSize = 8 << 20

type sessionData struct {
	owner, key, upload string
	parts              []storage.Part
	updated            time.Time
}
type sessions struct {
	mu     sync.Mutex
	store  storage.UploadStore
	active map[string]*sessionData
}

func (s *Service) initStore() {
	s.chunks.store = storage.NewLocalStorage(filepath.Join(s.root, "staging"))
	s.chunks.active = map[string]*sessionData{}
}
func (s *Service) expire(ctx context.Context) {
	u := &s.chunks
	u.mu.Lock()
	defer u.mu.Unlock()
	for k, session := range u.active {
		if time.Since(session.updated) > time.Hour {
			if u.store.AbortMultipart(ctx, session.key, session.upload) == nil {
				delete(u.active, k)
			}
		}
	}
}
func (s *Service) part(ctx context.Context, r io.Reader, name, user, key string, n, total int) (Asset, error) {
	if n < 1 || total < 2 || n > total || total > 63 {
		return Asset{}, errInvalid
	}
	b, err := io.ReadAll(io.LimitReader(r, chunkSize+1))
	if err != nil || len(b) == 0 || len(b) > chunkSize || n < total && len(b) != chunkSize || (n-1)*chunkSize+len(b) > maxFile {
		return Asset{}, errInvalid
	}
	u := &s.chunks
	u.mu.Lock()
	defer u.mu.Unlock()
	if key == "" && n == 1 {
		if len(u.active) >= 16 {
			return Asset{}, errors.New("上传队列已满")
		}
		key = uuid.NewString()
		object := "showcase-staging/" + key
		uid, err := u.store.InitMultipart(ctx, object, "application/octet-stream")
		if err != nil {
			return Asset{}, err
		}
		u.active[key] = &sessionData{owner: user, key: object, upload: uid, updated: time.Now()}
	}
	session := u.active[key]
	if session == nil || session.owner != user || n > len(session.parts)+1 || len(session.parts) > n {
		return Asset{}, errInvalid
	}
	tag, err := u.store.UploadPart(ctx, session.key, session.upload, n, b)
	if err != nil {
		return Asset{}, err
	}
	session.parts = append(session.parts[:n-1], storage.Part{Number: n, ETag: tag})
	session.updated = time.Now()
	if n < total {
		return Asset{ID: key, State: "uploading"}, nil
	}
	path, err := u.store.CompleteMultipart(ctx, session.key, session.upload, session.parts)
	if err != nil {
		return Asset{}, err
	}
	delete(u.active, key)
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		_ = u.store.Delete(cleanup, path)
	}()
	src, err := u.store.Get(ctx, path)
	if err != nil {
		return Asset{}, err
	}
	defer src.Close()
	return s.upload(ctx, src, name, user)
}
func (s *Service) PrivateStaging(ctx context.Context) error {
	bucket := os.Getenv("SHOWCASE_PRIVATE_R2_BUCKET")
	if bucket == "" {
		return nil
	}
	st, err := storage.NewR2Storage(ctx, os.Getenv("SHOWCASE_PRIVATE_R2_ENDPOINT"), os.Getenv("SHOWCASE_PRIVATE_R2_ACCOUNT"), os.Getenv("SHOWCASE_PRIVATE_R2_KEY"), os.Getenv("SHOWCASE_PRIVATE_R2_SECRET"), bucket, "https://private.invalid")
	if err != nil {
		return fmt.Errorf("private staging: %w", err)
	}
	s.chunks.store = st
	return nil
}
