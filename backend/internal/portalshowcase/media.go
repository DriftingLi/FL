package portalshowcase

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

const maxFile = 500 << 20

func (s *Service) upload(ctx context.Context, r io.Reader, name, user string) (Asset, error) {
	var a Asset
	if err := os.MkdirAll(s.root, 0700); err != nil {
		return a, err
	}
	tmp, err := os.CreateTemp(s.root, "incoming-")
	if err != nil {
		return a, err
	}
	defer os.Remove(tmp.Name())
	h := sha256.New()
	size, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(r, maxFile+1))
	tmp.Close()
	if err != nil || size > maxFile || size < 12 {
		return a, errInvalid
	}
	f, err := os.Open(tmp.Name())
	if err != nil {
		return a, err
	}
	buf := make([]byte, 512)
	n, _ := f.Read(buf)
	f.Close()
	video := string(buf[4:8]) == "ftyp"
	if !video && (size > 15<<20 || !slices.Contains([]string{"image/jpeg", "image/png", "image/webp"}, http.DetectContentType(buf[:n]))) {
		return a, errors.New("请上传 JPEG、PNG、WebP 或 MP4、MOV")
	}
	id := fmt.Sprintf("%x", h.Sum(nil))
	a = Asset{ID: id, Name: name, Original: name, Uploader: user, Bytes: size, Video: video, Auth: "pending", State: "queued", Version: 1, Focus: 50}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var found Asset
		res := tx.Where("id=?", id).Limit(1).Find(&found)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected > 0 {
			a = found
			return nil
		}
		if err := tx.Create(&a).Error; err != nil {
			return err
		}
		dir := filepath.Join(s.root, id)
		if err := os.MkdirAll(dir, 0700); err != nil {
			return err
		}
		if err := os.Rename(tmp.Name(), filepath.Join(dir, "original")); err != nil {
			return err
		}
		return tx.Create(&Job{ID: id, Until: time.Now()}).Error
	})
	return a, err
}
func process(ctx context.Context, dir string, a *Asset) ([]Variant, error) {
	src := filepath.Join(filepath.Dir(dir), "original")
	format := "image2"
	if a.Video {
		format = "mov"
	}
	input := []string{"-v", "error", "-protocol_whitelist", "file", "-f", format}
	if !a.Video {
		input = append(input, "-pattern_type", "none")
	}
	raw, err := exec.CommandContext(ctx, "ffprobe", append(input, "-select_streams", "v:0", "-show_entries", "stream=width,height,codec_name:format=duration", "-of", "json", src)...).Output()
	if err != nil {
		return nil, err
	}
	var info struct {
		Streams []struct {
			Width, Height int
			Codec         string `json:"codec_name"`
		}
		Format struct{ Duration string }
	}
	if json.Unmarshal(raw, &info) != nil || len(info.Streams) != 1 {
		return nil, errInvalid
	}
	v := info.Streams[0]
	a.Width = v.Width
	a.Height = v.Height
	a.Codec = v.Codec
	if v.Width < 2 || v.Height < 2 || int64(v.Width)*int64(v.Height) > 50000000 {
		return nil, errInvalid
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	variants := []Variant{}
	run := func(name string, args ...string) error {
		path := filepath.Join(dir, name)
		cmd := append(slices.Clone(input), "-threads", "2", "-i", src, "-map_metadata", "-1", "-map", "0:v:0", "-threads", "2")
		cmd = append(cmd, args...)
		cmd = append(cmd, "-fs", "524288000", path)
		if err := exec.CommandContext(ctx, "ffmpeg", cmd...).Run(); err != nil {
			return err
		}
		stat, err := os.Stat(path)
		if err != nil || stat.Size() == 0 || stat.Size() >= maxFile {
			return errInvalid
		}
		variants = append(variants, Variant{a.ID, name, path})
		return nil
	}
	if a.Video {
		a.Duration, _ = strconv.ParseFloat(info.Format.Duration, 64)
		if a.Duration <= 0 || a.Duration > 600 || a.Poster >= a.Duration || !slices.Contains([]string{"h264", "hevc"}, a.Codec) {
			return nil, errInvalid
		}
		args := []string{"-vf", "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-t", "600"}
		if a.Audio {
			args = append(args, "-map", "0:a:0?", "-c:a", "aac")
		} else {
			args = append(args, "-an")
		}
		if err := run("play.mp4", args...); err != nil {
			return nil, err
		}
	}
	for name, width := range map[string]int{"thumb.jpg": 640, "detail.jpg": 1440, "hd.jpg": 2560} {
		args := []string{"-frames:v", "1", "-q:v", "3", "-vf", fmt.Sprintf("scale='min(iw,%d)':-2", width)}
		if a.Video {
			at := a.Poster
			if at == 0 {
				at = a.Duration * .5
			}
			args = append(args, "-ss", fmt.Sprint(at))
		}
		if err := run(name, args...); err != nil {
			return nil, err
		}
	}
	return variants, nil
}
func (s *Service) RunMedia(ctx context.Context) error {
	s.expire(ctx)
	var j Job
	var a Asset
	db := s.db.WithContext(ctx)
	err := db.Transaction(func(tx *gorm.DB) error {
		r := tx.Clauses(lock).Where("until < ?", time.Now()).Order("until").Limit(1).Find(&j)
		if r.Error != nil || r.RowsAffected == 0 {
			return r.Error
		}
		j.Attempts++
		j.Lease = uuid.NewString()
		j.Until = time.Now().Add(21 * time.Minute)
		if err := tx.Save(&j).Error; err != nil {
			return err
		}
		if err := tx.Clauses(lock).First(&a, "id=?", j.ID).Error; err != nil {
			return err
		}
		a.State = "processing"
		return tx.Save(&a).Error
	})
	if err != nil || j.ID == "" {
		return err
	}
	dir := filepath.Join(s.root, j.ID, j.Lease)
	sub, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	files, failure := process(sub, dir, &a)
	err = db.Transaction(func(tx *gorm.DB) error {
		r := tx.Where("id=? AND lease=?", j.ID, j.Lease).Delete(&Job{})
		if r.Error != nil || r.RowsAffected == 0 {
			return errConflict
		}
		a.Version++
		a.State = "ready"
		if failure != nil {
			a.State = "failed"
			if j.Attempts < 3 {
				a.State = "queued"
				j.Until = time.Now().Add(time.Minute)
				if err := tx.Create(&j).Error; err != nil {
					return err
				}
			}
		} else {
			if err := tx.Where("id=?", j.ID).Delete(&Variant{}).Error; err != nil {
				return err
			}
			if err := tx.Create(&files).Error; err != nil {
				return err
			}
		}
		return tx.Save(&a).Error
	})
	if err != nil || failure != nil {
		os.RemoveAll(dir)
	}
	return errors.Join(err, failure)
}
func (s *Service) ready(tx *gorm.DB, a Asset) bool {
	var files []Variant
	if tx.Where("id=?", a.ID).Find(&files).Error != nil || len(files) < 3 || a.Video && len(files) < 4 {
		return false
	}
	for _, v := range files {
		if st, err := os.Stat(v.Path); err != nil || st.Size() == 0 {
			return false
		}
	}
	return true
}
func (s *Service) media(ctx context.Context, id string) ([]Asset, error) {
	q := s.db.WithContext(ctx)
	if id != "" {
		q = q.Where("id=?", id)
	}
	var rows []Asset
	if err := q.Order("created_at desc").Find(&rows).Error; err != nil {
		return nil, err
	}
	entries, err := s.entries(ctx, "")
	if err != nil {
		return nil, err
	}
	for i, a := range rows {
		for _, e := range entries {
			if slices.Contains(refs(e.Draft), a.ID) || e.Live != nil && slices.Contains(refs(*e.Live), a.ID) {
				rows[i].Refs = append(rows[i].Refs, e.Code)
			}
		}
	}
	return rows, nil
}
func (s *Service) updateAsset(ctx context.Context, id, op string, in Asset) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var a Asset
		if tx.Clauses(lock).First(&a, "id=?", id).Error != nil || a.Version != in.Version || a.State == "processing" {
			return errConflict
		}
		switch op {
		case "delete":
			var entries []Entry
			if err := tx.Find(&entries).Error; err != nil {
				return err
			}
			for _, e := range entries {
				if slices.Contains(refs(e.Draft), id) || e.Live != nil && slices.Contains(refs(*e.Live), id) {
					return errors.New("素材已被引用")
				}
			}
			var count int64
			if err := tx.Model(&Industry{}).Where("cover=?", id).Count(&count).Error; err != nil || count != 0 {
				return errConflict
			}
			for _, row := range []any{&Job{}, &Variant{}, &Asset{}} {
				if err := tx.Where("id=?", id).Delete(row).Error; err != nil {
					return err
				}
			}
			return nil
		case "authorization":
			if !slices.Contains([]string{"public", "pending", "internal", "redact", "revoked"}, in.Auth) || in.Auth == "public" && (strings.TrimSpace(in.Notes) == "" || a.State != "ready") {
				return errInvalid
			}
			a.Auth = in.Auth
			a.Notes = in.Notes
		case "poster", "retry":
			if in.Poster < 0 || a.State == "queued" {
				return errInvalid
			}
			a.Poster = in.Poster
			a.Audio = in.Audio
			a.Auth = "pending"
			a.State = "queued"
			if err := tx.Create(&Job{ID: id, Until: time.Now()}).Error; err != nil {
				return err
			}
		default:
			a.Name = in.Name
			a.Source = in.Source
			a.Notes = in.Notes
			a.Tags = in.Tags
			a.Taken = in.Taken
			a.Subtitle = in.Subtitle
			a.Focus = max(0, min(100, in.Focus))
		}
		a.Version++
		return tx.Save(&a).Error
	})
}
func (s *Service) file(ctx context.Context, id, name string, private bool) (*os.File, error) {
	db := s.db.WithContext(ctx)
	var a Asset
	if err := db.First(&a, "id=?", id).Error; err != nil {
		return nil, err
	}
	if private && name == "original" {
		return os.Open(filepath.Join(s.root, id, "original"))
	}
	if !private {
		if a.Auth != "public" || a.State != "ready" {
			return nil, errInvalid
		}
		var n int64
		if err := s.visible(db).Where("code IN (?)", db.Model(&Relation{}).Select("code").Where("kind='media' AND target=?", id)).Count(&n).Error; err != nil || n == 0 {
			return nil, errInvalid
		}
	}
	var v Variant
	if err := db.First(&v, "id=? AND name=?", id, name).Error; err != nil {
		return nil, err
	}
	return os.Open(v.Path)
}
