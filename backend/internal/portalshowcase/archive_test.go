package portalshowcase

import (
	"encoding/json"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"os"
	"path/filepath"
	"testing"
)

// Optional, isolated rehearsal. Never connects to a configured application database or model.
func TestPrivateArchive(t *testing.T) {
	dir := os.Getenv("SHOWCASE_LOCAL_FIXTURES")
	if dir == "" {
		t.Skip("local fixture manifest")
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	var rows []struct {
		Slug, Title, Type, Notes string
		Files                    []string
		Verified                 bool
	}
	data, err := os.ReadFile(filepath.Join(dir, "待核实草稿.json"))
	check(err)
	check(json.Unmarshal(data, &rows))
	root := t.TempDir()
	if os.Getenv("SHOWCASE_KEEP_LOCAL") == "1" {
		root, err = os.MkdirTemp(dir, "私有验证库-")
		check(err)
	}
	db, err := gorm.Open(sqlite.Open(filepath.Join(root, "review.db")), &gorm.Config{})
	check(err)
	sql, err := db.DB()
	check(err)
	defer sql.Close()
	check(db.AutoMigrate(&Entry{}, &Asset{}, &Industry{}, &Relation{}, &Job{}, &Translation{}, &Variant{}))
	s := New(db, nil, root)
	ctx := t.Context()
	for _, r := range rows {
		if r.Verified {
			t.Fatal("expected pending records")
		}
		d := Content{Type: r.Type, Slug: r.Slug, Languages: map[string]Language{"zh": {Copy: Copy{Title: r.Title}}}, Industries: []string{}, Categories: []string{}, Products: []string{}, Related: []string{}, Gallery: []string{}}
		for _, name := range r.Files {
			if name != filepath.Base(name) {
				t.Fatal("invalid name")
			}
			f, err := os.Open(filepath.Join(dir, name))
			check(err)
			a, err := s.upload(ctx, f, name, "local")
			f.Close()
			check(err)
			check(s.RunMedia(ctx))
			d.Gallery = append(d.Gallery, a.ID)
			if d.Cover == "" {
				d.Cover = a.ID
			}
		}
		e, err := s.save(ctx, Entry{Kind: "case", Notes: r.Notes, Draft: d})
		check(err)
		if e.Live != nil || e.Verified {
			t.Fatal("unexpected live record")
		}
	}
	assets, err := s.media(ctx, "")
	check(err)
	for _, a := range assets {
		if a.State != "ready" || a.Auth != "pending" || a.Audio || !s.ready(db, a) {
			t.Fatal(a.Name)
		}
	}
	list, err := s.public(ctx, "", "", "", nil)
	check(err)
	if list.Total != 0 {
		t.Fatal("leak")
	}
	t.Log(root, len(assets), len(rows))
}
