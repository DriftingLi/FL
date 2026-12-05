package featured

import (
	"sort"
	"strings"

	"go.uber.org/zap"

	"forklift-training/internal/model"
)

// 补转结果的四档（#2981）。用四个具名字符串而不是一对 bool：
// 「干跑会补转」与「这次真的补上了」是两件事，运维靠它区分「哪些是这次动了库的」；
// 台账与 CLI 输出共用同一组字面量，不各自拼串。
const (
	// DocxBackfillConverted 这次补上了（或本来就该补，且转换成功）。
	DocxBackfillConverted = "converted"
	// DocxBackfillSkipped 已就绪，本轮没碰它——这是幂等的实现面。
	DocxBackfillSkipped = "skipped"
	// DocxBackfillFailed 转换失败，Reason 带作者可见的原因。
	DocxBackfillFailed = "failed"
	// DocxBackfillWouldConvert 干跑时「将来会补转」，本轮没有转换。
	DocxBackfillWouldConvert = "would-convert"
)

// DocxBackfillOptions 补转入参。
type DocxBackfillOptions struct {
	// Write 落库。零值 = 干跑：只清点，不转换、不落盘、不建状态行。
	Write bool
	// OnItem 每篇落定后回调一次。CLI 用它打进度：一份 Word 要几十秒，
	// 长批全程静默会让运维以为卡死。
	OnItem func(DocxBackfillItem)
}

// DocxBackfillItem 一篇的补转结果。
// Title 与 DocxURL 只为让清单能被人读——content_id 是机器键，运维要拿它回管理端搜。
type DocxBackfillItem struct {
	ContentID int
	Title     string
	DocxURL   string
	Outcome   string
	Reason    string
}

// DocxBackfillReport 一轮补转的结果。
//
// Files 是**去重后**的文件数：多篇文章可以指向同一份原文（转换是「这个文件」的函数），
// 而运维真正要估的是「要转几份 Word」——按文章数估会把共用文件算成两次。
type DocxBackfillReport struct {
	DryRun bool
	Files  int
	// Pending 本轮跑完之后，这批文件里仍停在「转换中」的份数（干跑不统计）。
	//
	// 这是一个**回读**出来的事实而不是断言：转换同步跑，所以正常应为 0；
	// 非 0 只可能是转换期间另一个进程（管理端上传）刚把这批里的某份文件重排了一次。
	// CLI 据此决定退出码，别把「我以为不会 pending」当成不会 pending。
	Pending int
	Items   []DocxBackfillItem
}

// Converted 本次真的补上的篇数（干跑恒为 0）。
func (r *DocxBackfillReport) Converted() int { return r.count(DocxBackfillConverted) }

// Skipped 已就绪、本轮没碰的篇数。
func (r *DocxBackfillReport) Skipped() int { return r.count(DocxBackfillSkipped) }

// Failed 失败的篇数。
func (r *DocxBackfillReport) Failed() int { return r.count(DocxBackfillFailed) }

// WouldConvert 干跑时「将来会补转」的篇数。
func (r *DocxBackfillReport) WouldConvert() int { return r.count(DocxBackfillWouldConvert) }

// Failures 失败清单（顺序与 Items 一致）。CLI 只打这一段给人看。
func (r *DocxBackfillReport) Failures() []DocxBackfillItem {
	out := make([]DocxBackfillItem, 0, r.Failed())
	for _, item := range r.Items {
		if item.Outcome == DocxBackfillFailed {
			out = append(out, item)
		}
	}
	return out
}

func (r *DocxBackfillReport) count(outcome string) int {
	n := 0
	for _, item := range r.Items {
		if item.Outcome == outcome {
			n++
		}
	}
	return n
}

// BackfillDocxContents 存量 docx 文章的正文块补转（#2981）。
//
// 转换走的是 ReconvertDocxContents / StartDocxConversion 背后那条**同一条**实现
// （RunDocxConversion）：产物落盘、图片回填、失败只写状态与原因、ready 才写块，
// 全在那一处。这里只做三件它不做的事——挑出存量、按文件去重、把结果摊成可读清单。
//
// 为什么不用 StartDocxConversion：它把转换排到后台 goroutine（网页路径必须如此，见
// docx_conversion.go 的注释）。CLI 一拍两散时进程退出会**掐掉**在飞的转换，库里留下
// 一条 pending 且没有任何产物——正是本票要求「跑完不许停在转换中」要防的形态。
// 所以这里直接同步调用 RunDocxConversion，一篇跑完才拿下篇。
//
// 幂等与续跑是同一件事：只跳过 ready，其余（没有记录 / failed / 上次留下的 pending）
// 都补。既然本函数从不先写 pending，中途被 kill 也只会留下「还没有记录」或上一次的状态，
// 重跑自然接着补，不会把已就绪的重转一遍，也不会多出第二份图片（图片键是内容寻址的）。
func (s *Service) BackfillDocxContents(opts DocxBackfillOptions) (*DocxBackfillReport, error) {
	articles, err := s.backfillCandidates()
	if err != nil {
		return nil, err
	}

	report := &DocxBackfillReport{DryRun: !opts.Write, Items: make([]DocxBackfillItem, 0, len(articles))}
	files, urls := groupByDocxURL(articles)
	report.Files = len(files)

	// 一次查完所有文件的现有状态，避免逐篇 N+1（长批会把它放大成上万次查询）。
	existing := s.docxConversionsByURL(urls)

	emit := func(item DocxBackfillItem) {
		report.Items = append(report.Items, item)
		if opts.OnItem != nil {
			opts.OnItem(item)
		}
	}

	for _, file := range files {
		outcome, reason := DocxBackfillSkipped, ""
		switch {
		case isDocxReady(existing[file.url]):
			// 已就绪：本轮一个字节都不动，这就是「重复执行不重转」。
		case !opts.Write:
			outcome = DocxBackfillWouldConvert
		default:
			outcome, reason = s.backfillOne(file.url)
		}
		for _, article := range file.articles {
			emit(DocxBackfillItem{
				ContentID: article.ContentID,
				Title:     article.Title,
				DocxURL:   file.url,
				Outcome:   outcome,
				Reason:    reason,
			})
		}
	}

	// 按 content_id 排序而不是按文件分组顺序：共用文件会让相邻两篇的报告行相隔很远，
	// 而运维是拿 content_id 对账的，机器可比的顺序比「按文件聚在一起」更好用。
	sort.SliceStable(report.Items, func(i, j int) bool {
		return report.Items[i].ContentID < report.Items[j].ContentID
	})
	if opts.Write {
		report.Pending = s.countDocxPending(urls)
	}
	return report, nil
}

// countDocxPending 回读这批文件里还有几份停在「转换中」。
// 读失败按 0 返回：这个数只用来把「安不安静地退出」讲清楚，不该让一次完整的补转
// 因为最后一条统计查询失败而被报成失败。
func (s *Service) countDocxPending(urls []string) int {
	if len(urls) == 0 {
		return 0
	}
	var n int64
	if err := s.db.Model(&model.FeaturedDocxConversion{}).
		Where("docx_url IN ? AND status = ?", urls, DocxConvertPending).
		Count(&n).Error; err != nil {
		s.logger.Warn("统计残留的转换中状态失败", zap.Error(err))
		return 0
	}
	return int(n)
}

// backfillCandidates 存量候选：已发布（status=1）且正文类型是 docx 的文章。
//
// 只收已发布：四条翻状态的写路径（Create / Update / Publish / PublishDueScheduled）
// 都已顺手补转一次（定时发布那条见 #3063），所以草稿不必在这里先烧一份 LibreOffice 时间。
// 本命令现在接手的是**历史与导入残行**：状态已发布、却始终没有转换行的那些
// （#2981 上线前的老文章、外部直写库的行）。
//
// docx_url 为空的 docx 行一律跳过：那是写侧不变量被破坏的残行，转换器拿不到原文，
// 让它进失败清单只会把真正的失败淹掉（读者端对这些行本来也显示「附件不可用」）。
func (s *Service) backfillCandidates() ([]model.FeaturedContent, error) {
	var rows []model.FeaturedContent
	if err := s.db.
		Where("content_type = ? AND status = ? AND docx_url <> ''", FeaturedContentTypeDocx, 1).
		Order("content_id").
		Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]model.FeaturedContent, 0, len(rows))
	for _, row := range rows {
		// 空白串也可能进库（历史导入直接写过），SQL 的 <> '' 拦不住。
		if strings.TrimSpace(row.DocxURL) == "" {
			continue
		}
		out = append(out, row)
	}
	return out, nil
}

// docxBackfillFile 一份原文 + 引用它的文章。
type docxBackfillFile struct {
	url      string
	articles []model.FeaturedContent
}

// groupByDocxURL 按文件去重，保留首次出现的顺序（查询已按 content_id 排序，故顺序稳定）。
func groupByDocxURL(articles []model.FeaturedContent) ([]*docxBackfillFile, []string) {
	files := make([]*docxBackfillFile, 0, len(articles))
	index := make(map[string]*docxBackfillFile, len(articles))
	urls := make([]string, 0, len(articles))
	for _, article := range articles {
		url := strings.TrimSpace(article.DocxURL)
		file, ok := index[url]
		if !ok {
			file = &docxBackfillFile{url: url}
			index[url] = file
			files = append(files, file)
			urls = append(urls, url)
		}
		file.articles = append(file.articles, article)
	}
	return files, urls
}

// isDocxReady 已就绪才算「不用再补」。
//
// failed 要重试：一份 Word 转不出来多半是 transient（sidecar 忙、超时），
// 重跑一次是人类唯一的自愈手段。pending 也必须接过来——
// 那是上一次进程被打断留下的悬垂状态，跳过它等于把「跑完不许停在转换中」交给运气。
func isDocxReady(row model.FeaturedDocxConversion) bool {
	return row.Status == DocxConvertReady
}

// backfillOne 转一份文件并把落定状态读回来当结果。
//
// 读库而不是让转换器返回错误：RunDocxConversion 把失败收成「状态 + 原因」落库，
// 那份原因正是作者在管理端看到的、也是运维该照抄进清单的那一句。
// 在这里另起一条错误通道会让同一个失败在库里有两种说法。
func (s *Service) backfillOne(docxURL string) (string, string) {
	s.RunDocxConversion(docxURL, nil)
	row := s.docxConversion(docxURL)
	if row == nil {
		// 转换写状态那一步也失败了（库不通等）：不能报成成功。
		return DocxBackfillFailed, "转换后读不到状态行（写状态失败）"
	}
	if row.Status == DocxConvertReady {
		return DocxBackfillConverted, ""
	}
	reason := strings.TrimSpace(row.Error)
	if reason == "" {
		reason = "转换未产出正文块"
	}
	return DocxBackfillFailed, reason
}
