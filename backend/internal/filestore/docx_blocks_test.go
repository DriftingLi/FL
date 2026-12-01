package filestore

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"go.uber.org/zap"
)

// docxFileBytes 上传用的假 docx 字节（ZIP 魔数开头；写成转义而不是字面控制字符）。
var docxFileBytes = []byte("PK\x03\x04 docx")

// TestConvertDocxPostsFileAndParsesBlocks 锁定 sidecar /convert-docx 的调用形状与响应解析：
// 文件走 multipart 字段 file（保留原名），产物拆成「块 JSON + 媒体清单」两半。
func TestConvertDocxPostsFileAndParsesBlocks(t *testing.T) {
	var gotFilename string
	var gotBody []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/convert-docx" {
			t.Errorf("sidecar 路径 = %q，期望 /convert-docx", r.URL.Path)
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			t.Errorf("缺少 multipart 字段 file: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		defer file.Close()
		gotFilename = header.Filename
		gotBody, _ = io.ReadAll(file)
		_, _ = io.WriteString(w, `{"success":true,"version":1,
			"blocks":[{"type":"image","src":"docx-media/abc.png","alt":"图"}],
			"media":[{"src":"docx-media/abc.png","contentType":"image/png","base64":"aGk="}]}`)
	}))
	defer server.Close()

	store := NewFileStore(server.URL, &fileStoreMemStorage{}, zap.NewNop())
	payload, err := store.ConvertDocx(docxFileBytes, "培训方案.docx")
	if err != nil {
		t.Fatalf("调用 docx 转换失败: %v", err)
	}
	if gotFilename != "培训方案.docx" {
		t.Errorf("sidecar 收到的文件名 = %q，期望保留原名", gotFilename)
	}
	if string(gotBody) != string(docxFileBytes) {
		t.Errorf("sidecar 收到的字节 = %q，期望原文", gotBody)
	}
	if payload.Version != 1 {
		t.Errorf("version = %d，期望 1", payload.Version)
	}
	if len(payload.Blocks) == 0 {
		t.Fatal("没有解析出正文块")
	}
	if len(payload.Media) != 1 || payload.Media[0].Src != "docx-media/abc.png" {
		t.Fatalf("媒体清单 = %+v，期望一条 docx-media/abc.png", payload.Media)
	}
	// 契约里媒体项的键是 camelCase contentType（见 docs/design/2975-docx正文块契约.md）。
	if payload.Media[0].ContentType != "image/png" {
		t.Errorf("contentType = %q，期望 image/png（键名要对上 sidecar）", payload.Media[0].ContentType)
	}
}

// TestConvertDocxUnavailableWhenSidecarURLMissing 未配置 sidecar 时要给出具名错误——
// 由调用方写进「失败（带原因）」，而不是静默当成「空正文」。
func TestConvertDocxUnavailableWhenSidecarURLMissing(t *testing.T) {
	store := NewFileStore("", &fileStoreMemStorage{}, zap.NewNop())
	if _, err := store.ConvertDocx([]byte("PK"), "a.docx"); err != ErrDocxConversionUnavailable {
		t.Fatalf("err = %v，期望 ErrDocxConversionUnavailable", err)
	}
	if _, err := store.ConvertDocx(nil, "a.docx"); err == nil {
		t.Fatal("空内容应报错")
	}
}

// TestConvertDocxPropagatesSidecarFailure 转换失败要把 sidecar 的原因带出来（作者可见）。
func TestConvertDocxPropagatesSidecarFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = io.WriteString(w, `{"success":false,"error":"LibreOffice 转换 docx 失败(rc=1)"}`)
	}))
	defer server.Close()

	store := NewFileStore(server.URL, &fileStoreMemStorage{}, zap.NewNop())
	_, err := store.ConvertDocx([]byte("PK"), "a.docx")
	if err == nil || err.Error() != "LibreOffice 转换 docx 失败(rc=1)" {
		t.Fatalf("err = %v，期望原样带回 sidecar 的失败原因", err)
	}

	// 响应里没有原因时，退化成 HTTP 状态码，不能给出空错误。
	server2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = io.WriteString(w, `{"success":false}`)
	}))
	defer server2.Close()
	store2 := NewFileStore(server2.URL, &fileStoreMemStorage{}, zap.NewNop())
	if _, err := store2.ConvertDocx([]byte("PK"), "a.docx"); err == nil {
		t.Fatal("失败响应应报错")
	}
}

// TestSaveDocxMediaUsesContentAddressedKey 文档内图片：key 沿用 sidecar 的内容寻址名
// （重转要落到同一个 key），且不经过 WebP 压缩（字节变了就等于换了 key）。
func TestSaveDocxMediaUsesContentAddressedKey(t *testing.T) {
	st := &fileStoreMemStorage{}
	store := NewFileStore("", st, zap.NewNop())
	url, err := store.SaveDocxMedia("docx-media/abc123.png", []byte("png-bytes"), "image/png")
	if err != nil {
		t.Fatalf("写入文档内图片失败: %v", err)
	}
	if url != "/static/uploads/featured/docx-media/abc123.png" {
		t.Errorf("url = %q，期望 featured/docx-media/ 下的内容寻址地址", url)
	}
	if len(st.savedKeys) != 1 || st.savedKeys[0] != "featured/docx-media/abc123.png" {
		t.Fatalf("落盘 key = %v，期望 featured/docx-media/abc123.png", st.savedKeys)
	}
	// 同一个 src 再写一次 ⇒ 同一个 key（重转不产生重复图片）。
	if _, err := store.SaveDocxMedia("docx-media/abc123.png", []byte("png-bytes"), "image/png"); err != nil {
		t.Fatalf("重复写入失败: %v", err)
	}
	if len(st.savedKeys) != 2 || st.savedKeys[0] != st.savedKeys[1] {
		t.Errorf("两次写入落到了不同 key: %v", st.savedKeys)
	}
	// URL 要能通过本站附件白名单（Caddy 也按前缀放行）。
	if !IsSiteAttachmentURL(url, FeaturedDocxMediaDirPrefix) {
		t.Errorf("url = %q 未通过本站前缀判定", url)
	}
	if _, err := store.SaveDocxMedia("", []byte("x"), "image/png"); err == nil {
		t.Error("缺文件名应报错")
	}
	if _, err := store.SaveDocxMedia("docx-media/a.png", nil, "image/png"); err == nil {
		t.Error("空内容应报错")
	}
}
