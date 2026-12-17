package portalproduct

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestIndexArchiveFilenames(t *testing.T) {
	const gbk = "\xd6\xd0\xce\xc4.jpg"
	for _, tc := range []struct {
		name    string
		entries []string
		issue   string
	}{
		{"mixed", []string{gbk, "电瓶.png", "cover.jpg"}, ""},
		{"duplicate", []string{gbk, "中文.jpg"}, "同名文件"},
		{"nested", []string{"dir/" + gbk}, "根目录"},
		{"invalid", []string{"\xff.jpg"}, "编码"},
		{"unsupported", []string{gbk + ".txt"}, "不支持"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var buf bytes.Buffer
			w := zip.NewWriter(&buf)
			for _, name := range tc.entries {
				if _, err := w.Create(name); err != nil {
					t.Fatal(err)
				}
			}
			if err := w.Close(); err != nil {
				t.Fatal(err)
			}
			files, err := indexArchive(bytes.NewReader(buf.Bytes()), int64(buf.Len()), nil)
			if tc.issue != "" {
				if err == nil || !strings.Contains(err.Error(), tc.issue) {
					t.Fatalf("expected %q, got %v", tc.issue, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			for _, name := range []string{"中文.jpg", "电瓶.png", "cover.jpg"} {
				if files[name] == nil {
					t.Errorf("missing %q", name)
				}
			}
		})
	}
}

func TestImportPhotoSequence(t *testing.T) {
	files := map[string]*zip.File{"a.png": {}, "b.png": {}}
	images := map[string]pendingMedia{"a.png": {Media: Media{ID: "a"}}, "b.png": {Media: Media{ID: "b"}}}
	var fields Fields
	if err := importPhotos(t.Context(), &fields, [3]string{"a.png", "b.png"}, files, images); err != nil || fields.Cover != "a" || fields.Image2 != "b" || fields.Image3 != "" {
		t.Fatalf("two photos: %+v, %v", fields, err)
	}
	for _, names := range [][3]string{{}, {"a.png", "", "b.png"}, {"a.png", "a.png"}, {"a.png", "b.png", "missing.png"}} {
		if err := importPhotos(t.Context(), &Fields{}, names, files, images); err == nil {
			t.Errorf("accepted %v", names)
		}
	}
}
