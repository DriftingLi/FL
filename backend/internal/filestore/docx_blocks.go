package filestore

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"path"
	"strings"
	"time"
)

// ErrDocxConversionUnavailable docx 转换服务（libreoffice sidecar）未配置。
// 与图片压缩不同：压缩失败可以静默降级为原图，正文块转不出来没有降级路径，
// 调用方要把它写成「失败（带原因）」让作者看见。
var ErrDocxConversionUnavailable = errors.New("docx 转换服务未配置")

// DocxMedia 转换产物里的一张文档内图片：块里的 src 是内容寻址的相对键
// （docx-media/<sha1>.<ext>），字节以 base64 回传，落盘与 URL 回填由调用方做。
type DocxMedia struct {
	Src         string `json:"src"`
	ContentType string `json:"contentType"`
	Base64      string `json:"base64"`
}

// DocxBlocksPayload sidecar /convert-docx 的产物：块 JSON（未回填图片地址）+ 媒体清单。
type DocxBlocksPayload struct {
	Version int
	Blocks  json.RawMessage
	Media   []DocxMedia
}

// ConvertDocx 把 .docx 字节交给 sidecar 转成正文块（ADR-0114 / #2975 契约)。
// 返回的块里图片 src 仍是相对键，公开 URL 由调用方落盘后回填。
func (s *FileStore) ConvertDocx(content []byte, filename string) (*DocxBlocksPayload, error) {
	if s.libreofficeSidecarURL == "" {
		return nil, ErrDocxConversionUnavailable
	}
	if len(content) == 0 {
		return nil, errors.New("docx 内容为空")
	}
	if filename == "" {
		filename = "document.docx"
	}

	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		return nil, fmt.Errorf("构造 docx 转换 multipart 失败: %w", err)
	}
	if _, err := part.Write(content); err != nil {
		return nil, fmt.Errorf("写入 docx 转换 multipart 失败: %w", err)
	}
	if err := writer.Close(); err != nil {
		return nil, fmt.Errorf("关闭 docx 转换 multipart 失败: %w", err)
	}

	url := strings.TrimSuffix(s.libreofficeSidecarURL, "/") + "/convert-docx"
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, url, body)
	if err != nil {
		return nil, fmt.Errorf("构造 docx 转换请求失败: %w", err)
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("调用 docx 转换服务失败: %w", err)
	}
	defer resp.Body.Close()

	var result struct {
		Success bool            `json:"success"`
		Error   string          `json:"error"`
		Version int             `json:"version"`
		Blocks  json.RawMessage `json:"blocks"`
		Media   []DocxMedia     `json:"media"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("解析 docx 转换响应失败: %w", err)
	}
	if !result.Success {
		reason := strings.TrimSpace(result.Error)
		if reason == "" {
			reason = fmt.Sprintf("转换服务返回 HTTP %d", resp.StatusCode)
		}
		return nil, errors.New(reason)
	}
	if len(result.Blocks) == 0 {
		return nil, errors.New("转换服务未返回正文块")
	}
	return &DocxBlocksPayload{Version: result.Version, Blocks: result.Blocks, Media: result.Media}, nil
}

// SaveDocxMedia 把转换产物的图片写入 featured/docx-media/，返回公开 URL。
//
// 与 Save 的两处不同都是刻意的：① key 直接沿用 sidecar 的内容寻址名（docx-media/<sha1>.<ext>）——
// 同一张图在重转后必须落到同一个 key 上，时间戳命名会让每次重转都多一份重复文件；
// ② 不做 WebP 压缩——内容寻址靠字节求 SHA-1，压缩改变字节就等于改变 key 的语义。
func (s *FileStore) SaveDocxMedia(src string, content []byte, contentType string) (string, error) {
	name := path.Base(strings.TrimSpace(src))
	if name == "" || name == "." || name == "/" {
		return "", errors.New("docx 媒体缺少文件名")
	}
	if len(content) == 0 {
		return "", errors.New("docx 媒体内容为空")
	}
	if contentType == "" {
		contentType = mimeTypeFromExt(FileExtension(name))
	}
	key := FeaturedDocxMediaDirPrefix + "/" + name
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	return s.storage.Save(ctx, key, content, contentType)
}
