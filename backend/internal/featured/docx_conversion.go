package featured

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"strings"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/clock"
	"forklift-training/internal/model"
)

// docx 转换状态取值（ADR-0114 决定 2）。空串表示「没有转换记录」——存量 docx 文章与
// markdown 文章都是这个状态，读者端据此沿用 #2707 的 docx 卡。
const (
	DocxConvertPending = "pending"
	DocxConvertReady   = "ready"
	DocxConvertFailed  = "failed"
)

// 管理端两件输入不合法的事实（与 publish_time.go 的 ErrFeaturedStateInvalid 同族：都是
// 「客户端该改请求」而不是「服务端坏了」，由 handler 各落 400）。
var (
	// ErrFeaturedDocxConvertStatusInvalid 管理端列表的转换状态过滤取值不合法。
	ErrFeaturedDocxConvertStatusInvalid = errors.New("转换状态过滤无效（可选 pending / ready / failed）")
	// ErrFeaturedReconvertIDsInvalid 重转请求的 id 列表为空（单篇与批量同一入口，空列表没有语义）。
	ErrFeaturedReconvertIDsInvalid = errors.New("请至少选择一篇内容（content_ids 不能为空）")
)

// validateDocxConvertStatus 校验转换状态过滤取值；空串表示「全部」。
//
// 三档之外一律报错而不是静默当「全部」：静默回落会让作者以为筛过了，实际看到的是全部，
// 「一次找出所有失败的文章」这件事就失效了（与 validateFeaturedState 同一判据）。
func validateDocxConvertStatus(status string) error {
	switch status {
	case "", DocxConvertPending, DocxConvertReady, DocxConvertFailed:
		return nil
	default:
		return ErrFeaturedDocxConvertStatusInvalid
	}
}

// DocxBlocksVersion 正文块契约版本，与 libreoffice-sidecar 的 BLOCKS_VERSION 同值。
// 落库时连同 blocks 一起存成 {version, blocks}，读者端按版本决定怎么解释块。
const DocxBlocksVersion = 1

// DocxConversionRunner 把一个 docx 文件变成「正文块 JSON + 已落盘的图片 URL」。
// content 为空时由实现自己按 docxURL 读原文（重转/补转路径靠它）。
// 抽成函数是为了让测试注入替身：真转换要 Sidecar + LibreOffice，契约测试不该依赖它。
type DocxConversionRunner func(docxURL string, content []byte) (json.RawMessage, []string, error)

// Option 服务构造选项。
type Option func(*Service)

// WithDocxConverter 替换 docx 转换实现（测试用）。
func WithDocxConverter(runner DocxConversionRunner) Option {
	return func(s *Service) { s.docxConvert = runner }
}

// WithSynchronousDocxConversion 让转换在当前 goroutine 里跑完（测试用）。
// 生产路径必须是异步：转换要几十秒且 Sidecar 全局串行，压在上传请求里会把上传拖死。
func WithSynchronousDocxConversion() Option {
	return func(s *Service) { s.runAsync = func(f func()) { f() } }
}

// docxConvert 转换器；nil 时用 Sidecar 实现。
func (s *Service) converter() DocxConversionRunner {
	if s.docxConvert != nil {
		return s.docxConvert
	}
	return s.convertDocxViaSidecar
}

// convertDocxViaSidecar 生产实现：读原文 → Sidecar 转块 → 图片落盘 → 回填公开 URL。
// 任何一张图落盘失败都整次判失败——半套正文块（图片地址还是相对键）比没有更糟，
// 读者端会拿到一批 404。
func (s *Service) convertDocxViaSidecar(docxURL string, content []byte) (json.RawMessage, []string, error) {
	if s.fileSvc == nil {
		return nil, nil, errors.New("文件服务未初始化")
	}
	if len(content) == 0 {
		data, _, err := s.fileSvc.Read(docxURL)
		if err != nil {
			return nil, nil, fmt.Errorf("读取 docx 原文失败: %w", err)
		}
		content = data
	}
	payload, err := s.fileSvc.ConvertDocx(content, path.Base(docxURL))
	if err != nil {
		return nil, nil, err
	}
	mediaURLs := make([]string, 0, len(payload.Media))
	mapping := make(map[string]string, len(payload.Media))
	for _, media := range payload.Media {
		raw, decodeErr := base64.StdEncoding.DecodeString(media.Base64)
		if decodeErr != nil {
			return nil, nil, fmt.Errorf("解码文档内图片失败: %w", decodeErr)
		}
		url, saveErr := s.fileSvc.SaveDocxMedia(media.Src, raw, media.ContentType)
		if saveErr != nil {
			return nil, nil, fmt.Errorf("写入文档内图片失败: %w", saveErr)
		}
		mapping[media.Src] = url
		mediaURLs = append(mediaURLs, url)
	}
	blocks, err := rewriteDocxMediaSrcs(payload.Blocks, mapping)
	if err != nil {
		return nil, nil, err
	}
	return blocks, mediaURLs, nil
}

// rewriteDocxMediaSrcs 把块 JSON 里所有 image.src 从相对键换成公开 URL。
// 契约里只有 image 块带 src，但这里不按块类型过滤：未知块类型也要原样带走，
// 换错的风险由 mapping 命中与否兜住（没命中就保持原值）。
func rewriteDocxMediaSrcs(raw json.RawMessage, mapping map[string]string) (json.RawMessage, error) {
	if len(raw) == 0 || len(mapping) == 0 {
		return raw, nil
	}
	var root any
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil, fmt.Errorf("解析正文块失败: %w", err)
	}
	rewriteDocxMediaNode(root, mapping)
	out, err := json.Marshal(root)
	if err != nil {
		return nil, fmt.Errorf("序列化正文块失败: %w", err)
	}
	return out, nil
}

func rewriteDocxMediaNode(node any, mapping map[string]string) {
	switch value := node.(type) {
	case map[string]any:
		if src, ok := value["src"].(string); ok {
			if url, hit := mapping[src]; hit {
				value["src"] = url
			}
		}
		for _, child := range value {
			rewriteDocxMediaNode(child, mapping)
		}
	case []any:
		for _, child := range value {
			rewriteDocxMediaNode(child, mapping)
		}
	}
}

// StartDocxConversion 记一行「转换中」并把转换排到后台，返回此刻的状态。
//
// 先同步落 pending 再异步开跑，是为了两件事同时成立：上传响应与紧接着的管理端列表
// 都能确定性读到「转换中」（AC1），而 LibreOffice 那几十秒不压在上传请求里（AC8 的同一口径）。
// 同一 URL 重转时保留旧的 blocks：转换中途读者看到的还是上一版正文，不是空白。
func (s *Service) StartDocxConversion(docxURL string, content []byte) string {
	docxURL = strings.TrimSpace(docxURL)
	if docxURL == "" {
		return ""
	}
	if err := s.markDocxConversion(docxURL, DocxConvertPending, "", nil, nil); err != nil {
		s.logger.Warn("记录 docx 转换状态失败", zap.String("docx_url", docxURL), zap.Error(err))
		return ""
	}
	run := s.runAsync
	if run == nil {
		run = func(f func()) { go f() }
	}
	run(func() { s.RunDocxConversion(docxURL, content) })
	return DocxConvertPending
}

// RunDocxConversion 跑一次转换并落定状态。失败时只写状态与原因，不动已就绪的 blocks。
func (s *Service) RunDocxConversion(docxURL string, content []byte) {
	blocks, media, err := s.converter()(docxURL, content)
	if err != nil {
		if markErr := s.markDocxConversion(docxURL, DocxConvertFailed, docxFailureReason(err), nil, nil); markErr != nil {
			s.logger.Warn("记录 docx 转换失败状态失败", zap.String("docx_url", docxURL), zap.Error(markErr))
		}
		s.logger.Warn("docx 转换失败", zap.String("docx_url", docxURL), zap.Error(err))
		return
	}
	if len(blocks) == 0 {
		blocks = json.RawMessage("[]")
	}
	stored, err := json.Marshal(struct {
		Version int             `json:"version"`
		Blocks  json.RawMessage `json:"blocks"`
	}{Version: DocxBlocksVersion, Blocks: blocks})
	if err != nil {
		s.logger.Warn("序列化 docx 正文块失败", zap.String("docx_url", docxURL), zap.Error(err))
		return
	}
	if err := s.markDocxConversion(docxURL, DocxConvertReady, "", stored, media); err != nil {
		s.logger.Warn("记录 docx 转换完成状态失败", zap.String("docx_url", docxURL), zap.Error(err))
	}
}

// docxFailureReason 把错误收成作者可见的一句话。作者不是运维，不该看到内网地址与栈。
func docxFailureReason(err error) string {
	reason := strings.TrimSpace(err.Error())
	if reason == "" {
		reason = "文档转换失败"
	}
	return reason
}

// markDocxConversion 写状态行（不存在则建）。
// 只有 ready 才覆盖 blocks/media；failed 保留上一次的产物，重转失败不毁上一版（#2980 判据）。
func (s *Service) markDocxConversion(docxURL, status, errMsg string, blocks json.RawMessage, media []string) error {
	now := clock.Now()
	updates := map[string]any{
		"status":       status,
		"error":        errMsg,
		"attempted_at": now,
		"updated_at":   now,
	}
	if status == DocxConvertReady {
		updates["blocks"] = model.JSONB(blocks)
		mediaJSON, err := json.Marshal(media)
		if err != nil {
			return err
		}
		updates["media"] = model.JSONB(mediaJSON)
	}
	res := s.db.Model(&model.FeaturedDocxConversion{}).Where("docx_url = ?", docxURL).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected > 0 {
		return nil
	}
	row := model.FeaturedDocxConversion{
		DocxURL:     docxURL,
		Status:      status,
		Error:       errMsg,
		AttemptedAt: &now,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	if status == DocxConvertReady {
		row.Blocks = model.JSONB(blocks)
		mediaJSON, err := json.Marshal(media)
		if err != nil {
			return err
		}
		row.Media = model.JSONB(mediaJSON)
	}
	return s.db.Create(&row).Error
}

// ensureDocxConversion 存量补转：docx 文章指向的文件还没有转换记录时才启动一次。
// 已有记录一律不动——这是「只改标题不重转」的实现面（AC4）。
func (s *Service) ensureDocxConversion(docxURL string) {
	docxURL = strings.TrimSpace(docxURL)
	if docxURL == "" || s.docxConversion(docxURL) != nil {
		return
	}
	s.StartDocxConversion(docxURL, nil)
}

// dropDocxConversion 删掉一个文件 URL 的转换记录（换文件/删文章时）。
// 不删已落盘的图片：key 是内容寻址的，另一篇文档可能正用着同一张图。
func (s *Service) dropDocxConversion(docxURL string) {
	docxURL = strings.TrimSpace(docxURL)
	if docxURL == "" {
		return
	}
	if err := s.db.Where("docx_url = ?", docxURL).Delete(&model.FeaturedDocxConversion{}).Error; err != nil {
		s.logger.Warn("删除 docx 转换记录失败", zap.String("docx_url", docxURL), zap.Error(err))
	}
}

// docxConversion 读单个文件的转换记录；没有记录（含未配置）返回 nil。
// 读失败也返回 nil：「转换状态读不出来」不该让整篇内容读不出来（AC6）。
func (s *Service) docxConversion(docxURL string) *model.FeaturedDocxConversion {
	docxURL = strings.TrimSpace(docxURL)
	if docxURL == "" {
		return nil
	}
	var row model.FeaturedDocxConversion
	if err := s.db.Where("docx_url = ?", docxURL).First(&row).Error; err != nil {
		return nil
	}
	return &row
}

// docxConversionsByURL 一次查完一页里所有 docx 文件的转换记录（列表用，避免 N+1）。
func (s *Service) docxConversionsByURL(docxURLs []string) map[string]model.FeaturedDocxConversion {
	result := make(map[string]model.FeaturedDocxConversion, len(docxURLs))
	unique := make([]string, 0, len(docxURLs))
	seen := make(map[string]bool, len(docxURLs))
	for _, url := range docxURLs {
		url = strings.TrimSpace(url)
		if url == "" || seen[url] {
			continue
		}
		seen[url] = true
		unique = append(unique, url)
	}
	if len(unique) == 0 {
		return result
	}
	var rows []model.FeaturedDocxConversion
	if err := s.db.Where("docx_url IN ?", unique).Find(&rows).Error; err != nil {
		return result
	}
	for _, row := range rows {
		result[row.DocxURL] = row
	}
	return result
}

// UploadDocx 保存原文并立刻开始转换（ADR-0114 决定 2：上传即转）。
func (s *Service) UploadDocx(content []byte, filename string) (*FeaturedDocxUploadResult, error) {
	docxURL, err := s.SaveDocx(content, filename)
	if err != nil {
		return nil, err
	}
	status := s.StartDocxConversion(docxURL, content)
	return &FeaturedDocxUploadResult{
		DocxURL:           docxURL,
		FileName:          filename,
		FileSize:          int64(len(content)),
		DocxConvertStatus: status,
	}, nil
}

// applyDocxConversion 把转换记录摊到读者详情 DTO 上（公开详情一次带齐，AC2）。
// 状态为空串表示没有记录，读者端据此沿用 docx 卡。
//
// 只有 ready 才下发正文块：转换中与失败时库里留着的可能是上一版产物，但按 ADR-0114
// 决定 5 这两种状态一律退回 docx 卡——把旧块当current正文发出去，读者会读到「状态说失败、
// 正文却还能读」的自相矛盾内容。
func applyDocxConversion(dto *FeaturedContentDetailDTO, row *model.FeaturedDocxConversion) {
	if row == nil {
		return
	}
	dto.DocxConvertStatus = row.Status
	if row.Status == DocxConvertReady {
		dto.DocxBlocks = featuredDocxBlocks(row.Blocks)
	}
}

// applyDocxConversionAdminDetail 管理端详情：多带失败原因与最近尝试时间（作者排查用）。
// 正文块同样只在 ready 下发，理由同上。
func applyDocxConversionAdminDetail(dto *FeaturedContentAdminDetailDTO, row *model.FeaturedDocxConversion) {
	if row == nil {
		return
	}
	dto.DocxConvertStatus = row.Status
	dto.DocxConvertError = row.Error
	dto.DocxConvertAttemptedAt = featuredDocxAttemptedAt(row.AttemptedAt)
	if row.Status == DocxConvertReady {
		dto.DocxBlocks = featuredDocxBlocks(row.Blocks)
	}
}

func applyDocxConversionAdminList(dto *FeaturedContentAdminListDTO, row *model.FeaturedDocxConversion) {
	if row == nil {
		return
	}
	dto.DocxConvertStatus = row.Status
	dto.DocxConvertError = row.Error
	dto.DocxConvertAttemptedAt = featuredDocxAttemptedAt(row.AttemptedAt)
}

// featuredDocxConvertStatusScope 管理端列表「按转换状态筛选」（#2980）。
//
// 为什么是子查询而不是 JOIN：状态行与文章行是一对多之外的**两条独立事实**（见
// model.FeaturedDocxConversion 的注释——键是文件 URL，不挂 content_id），JOIN 会让
// paging.Query 的 COUNT 与 FIND 共享一个可能重复行集的作用域；IN 子查询对两半都天然正确。
//
// content_type 这一半不能省：markdown 文章的 docx_url 恒为空串，一旦库里存在一条
// docx_url 为空串的历史状态行，光靠 URL 匹配就会把 markdown 行也算成「失败」。
func featuredDocxConvertStatusScope(q *gorm.DB, status string) *gorm.DB {
	urls := q.Session(&gorm.Session{NewDB: true}).
		Model(&model.FeaturedDocxConversion{}).
		Select("docx_url").
		Where("status = ?", status)
	return q.Where("content_type = ? AND docx_url IN (?)", FeaturedContentTypeDocx, urls)
}

// ReconvertDocxContents 按 id 重转（#2980）：单篇与批量是同一个入口，逐篇回执。
//
// 逐篇独立：一篇失败（不存在 / 不是 docx / 排队失败）只写自己那条回执，不中断其余
// ——「批量重转不因单篇失败中断整批」是这条的全部理由。
//
// 回执里的状态是**此刻的**状态（StartDocxConversion 的返回值，恒为 pending）：转换本身
// 异步跑，请求不能等它（Sidecar 全局串行 + 一份 Word 几十秒，批量会直接撞上 60 秒 WriteTimeout）。
// 不在这里读一次库拿「最终状态」：同步替身与生产异步会让同一个字段的时序含义分叉。
func (s *Service) ReconvertDocxContents(contentIDs []int) (*FeaturedReconvertResult, error) {
	ids := make([]int, 0, len(contentIDs))
	seen := make(map[int]bool, len(contentIDs))
	for _, id := range contentIDs {
		if id <= 0 || seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return nil, ErrFeaturedReconvertIDsInvalid
	}
	result := &FeaturedReconvertResult{Results: make([]FeaturedReconvertItemDTO, 0, len(ids))}
	for _, id := range ids {
		result.Results = append(result.Results, s.reconvertOne(id))
	}
	return result, nil
}

// reconvertOne 重转一篇并给出回执。失败一律收成作者可读的一句话，不外发内部错误原文。
func (s *Service) reconvertOne(id int) FeaturedReconvertItemDTO {
	item := FeaturedReconvertItemDTO{ContentID: id}
	var row model.FeaturedContent
	if err := s.db.First(&row, id).Error; err != nil {
		item.DocxConvertError = "内容不存在"
		s.logger.Warn("重转找不到内容", zap.Int("content_id", id), zap.Error(err))
		return item
	}
	if row.ContentType != FeaturedContentTypeDocx || strings.TrimSpace(row.DocxURL) == "" {
		item.DocxConvertError = "这篇文章不是 Word 正文，无需重转"
		return item
	}
	status := s.StartDocxConversion(row.DocxURL, nil)
	if status == "" {
		item.DocxConvertError = "无法记录转换状态，请稍后重试"
		return item
	}
	item.DocxConvertStatus = status
	return item
}

// attachDocxConversions 给管理端列表整页补转换状态（一次 IN 查询）。
func (s *Service) attachDocxConversions(list []FeaturedContentAdminListDTO, items []model.FeaturedContent) {
	urls := make([]string, 0, len(items))
	for i := range items {
		urls = append(urls, items[i].DocxURL)
	}
	rows := s.docxConversionsByURL(urls)
	for i := range list {
		if row, ok := rows[items[i].DocxURL]; ok {
			applyDocxConversionAdminList(&list[i], &row)
		}
	}
}
