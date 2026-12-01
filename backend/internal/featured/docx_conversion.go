package featured

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"path"
	"strings"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/clock"
	"forklift-training/internal/filestore"
	"forklift-training/internal/model"
)

// docx 转换状态取值（ADR-0114 决定 2）。空串表示「没有转换记录」——存量 docx 文章与
// markdown 文章都是这个状态，读者端据此沿用 #2707 的 docx 卡。
const (
	DocxConvertPending = "pending"
	DocxConvertReady   = "ready"
	DocxConvertFailed  = "failed"
)

// 管理端三件输入不合法的事实（与 publish_time.go 的 ErrFeaturedStateInvalid 同族：都是
// 「客户端该改请求」而不是「服务端坏了」，由 handler 各落 400）。
var (
	// ErrFeaturedDocxConvertStatusInvalid 管理端列表的转换状态过滤取值不合法。
	ErrFeaturedDocxConvertStatusInvalid = errors.New("转换状态过滤无效（可选 pending / ready / failed）")
	// ErrFeaturedReconvertIDsInvalid 重转请求的 id 列表为空（单篇与批量同一入口，空列表没有语义）。
	ErrFeaturedReconvertIDsInvalid = errors.New("请至少选择一篇内容（content_ids 不能为空）")
	// ErrFeaturedReconvertIDsTooMany 重转请求的 id 数量超过上限。
	ErrFeaturedReconvertIDsTooMany = fmt.Errorf("一次最多重转 %d 篇，请分批提交", MaxReconvertIDs)
)

// MaxReconvertIDs 一次重转的 id 上限（#2980）。
//
// 上限的作用不是防超大请求体，是防「一次请求把整站的 docx 排进 sidecar」：转换逐篇同步排队，
// 而 sidecar 的 LO_LOCK 是全局串行锁——那批排队同时也会堵住所有作者的正常上传。
// 200 与列表页「全选当前页」的规模同量级：真需要更多就分批发，别让一次点击占住转换队列。
const MaxReconvertIDs = 200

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
//
// 同一 URL 重转时库里的旧 blocks 原样留着（failed 也不覆盖它们，重转失败毁不掉上一版）；
// 但**读者在重转期间看不到它们**：applyDocxConversion 只在 ready 下发正文块，所以新一次转换
// 跑完之前，读者端拿到的是 pending，渲染成「正在转换中」卡，不是上一版正文。
// 保留旧块的用途只有一个：一次失败的重转不该把上一篇能用的正文从库里抹掉。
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

// 作者可见的失败原因（#2974 AC13 / ADR-0114 决定 5）。三句话 + 一句兜底，按「作者下一步能做什么」分：
// 重传 / 等一会儿再试 / 这文档本身转不了（改 Markdown 或换文件）。
const (
	docxReasonSourceUnreadable = "读取原文失败，文件可能已丢失或不可读，请重新上传"
	docxReasonServiceDown      = "转换服务暂时不可用，请稍后重试"
	docxReasonDocumentInvalid  = "这份文档无法转换，可换一份文件重试或改用 Markdown 正文"
	docxReasonUnknown          = "文档转换失败，请稍后重试或联系管理员"
)

// docxFailureReason 把底层错误归成一句作者看得懂的话。
//
// 原文**不进**这里：err.Error() 里常见 `open C:\…\nope.docx`、`dial tcp: lookup libreoffice`、
// `Post "http://libreoffice:8000/convert-docx"` 这类内网地址与主机名，而这个字符串会落库
// （featured_docx_conversion.error）并原样发给作者 / 打进补转 CLI 清单。完整错误由调用方
// 走 s.logger.Warn 落到日志，运维的诊断面一点没丢——两条通道各给各的读者。
func docxFailureReason(err error) string {
	if err == nil {
		return docxReasonUnknown
	}
	// 先认「文件读不出来」：这条与 sidecar 无关，重试一百次也是同一个结果，作者唯一出路是重传。
	// 用 Contains 不是 HasPrefix：以后有人在中间多包一层前缀时，HasPrefix 会静默掉进兜底句，
	// 而兜底句会让作者以为「等一会儿再试」有用——这类判据宁可宽松也不要误判。
	if strings.Contains(err.Error(), docxReadFailurePrefix) {
		return docxReasonSourceUnreadable
	}
	// 再认 sidecar 通道的三态：没配 / 连不上（含 DNS lookup 与 dial 失败）/ 超时。
	if errors.Is(err, filestore.ErrDocxConversionUnavailable) ||
		isSidecarTransportFailure(err) ||
		isTimeout(err) {
		return docxReasonServiceDown
	}
	// 到了这一档说明 sidecar 应答了、只是说「这份转不出来」：那是文档本身的问题。
	if isDocumentConversionFailure(err) {
		return docxReasonDocumentInvalid
	}
	return docxReasonUnknown
}

// docxReadFailurePrefix convertDocxViaSidecar 读原文那一步的错误前缀（唯一来源，改一处即可）。
const docxReadFailurePrefix = "读取 docx 原文失败"

// isSidecarTransportFailure 判「请求没走到 sidecar 就失败了」：DNS / 连接 / 建请求。
// 用 *url.Error 与 net.OpError 认，而不是抓 err.Error() 里的字样——两个错误类型是标准库的
// 契约，而 "dial tcp" 这类串会随 Go 版本变（也要靠它们避开把作者姓名里的 "dial" 误判）。
func isSidecarTransportFailure(err error) bool {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return true
	}
	var opErr *net.OpError
	return errors.As(err, &opErr)
}

// isTimeout 超时归 sidecar 不可用那一档：一份几千页的 Word 也会超时，但作者能做的动作
// （稍后重试）与 sidecar 挂了完全一样，没必要为它单开一句话。
func isTimeout(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}

// isDocumentConversionFailure sidecar 应答了、但这份文档没转出来。
// 认得两种形态：① sidecar 回的 LibreOffice rc 失败串（见 libreoffice-sidecar/app.py 的
// `LibreOffice 转换 docx 失败(rc=…)`）；② 转换服务说产物是空的。
func isDocumentConversionFailure(err error) bool {
	msg := err.Error()
	switch {
	case strings.Contains(msg, "LibreOffice 转换 docx 失败"):
		return true
	case msg == "转换服务未返回正文块":
		return true
	case msg == "docx 内容为空":
		return true
	default:
		return false
	}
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
//
// 上限按**去重后**算（见 MaxReconvertIDs）：重复 id 不该占用配额，否则同一篇传两遍就少一个名额。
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
	if len(ids) > MaxReconvertIDs {
		return nil, ErrFeaturedReconvertIDsTooMany
	}
	result := &FeaturedReconvertResult{Results: make([]FeaturedReconvertItemDTO, 0, len(ids))}
	for _, id := range ids {
		result.Results = append(result.Results, s.reconvertOne(id))
	}
	return result, nil
}

// reconvertOne 重转一篇并给出回执。失败一律收成作者可读的一句话，不外发内部错误原文。
//
// 「不是 Word 正文」与「是 Word 正文但没挂文件」分开报：两者都是写侧不变量决定的残行，
// 但作者能做的动作不同——前者是选错了文章（重转本就无从谈起），后者是这篇的 Word 文件
// 没了、得重新上传，报成「无需重转」会让作者以为没事可做。
func (s *Service) reconvertOne(id int) FeaturedReconvertItemDTO {
	item := FeaturedReconvertItemDTO{ContentID: id}
	var row model.FeaturedContent
	if err := s.db.First(&row, id).Error; err != nil {
		item.DocxConvertError = "内容不存在"
		s.logger.Warn("重转找不到内容", zap.Int("content_id", id), zap.Error(err))
		return item
	}
	if row.ContentType != FeaturedContentTypeDocx {
		item.DocxConvertError = "这篇文章不是 Word 正文，无需重转"
		return item
	}
	if strings.TrimSpace(row.DocxURL) == "" {
		item.DocxConvertError = "这篇文章没有关联的 Word 文件，请重新上传"
		s.logger.Warn("重转遇到没有原文的 docx 行", zap.Int("content_id", id))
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
