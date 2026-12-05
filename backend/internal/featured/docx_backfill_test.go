// 存量 docx 正文块补转（#2981）的行为例。
//
// 只断言外部行为：哪些文章被选中、跑完之后库里读到什么、失败怎么隔离、重跑是不是空转。
// 转换器走替身（同 docx_conversion_test.go）：真转换要 Sidecar + LibreOffice。
package featured

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/clock"
	"forklift-training/internal/filestore"
	"forklift-training/internal/model"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// docxBackfillStub 转换替身：按文件计数、按文件判失败。
//
// 与 docxConversionStub 的差别只有一处：那个只有一个全局 failErr，这里要「第二篇坏、其余好」
// 才能验「单篇失败不中断整批」与「重跑接着补」——同一篇的成败必须互不牵连。
type docxBackfillStub struct {
	calls  map[string]int
	failOn map[string]error
	blocks json.RawMessage
	media  []string
}

func newDocxBackfillStub() *docxBackfillStub {
	return &docxBackfillStub{calls: map[string]int{}, failOn: map[string]error{}}
}

func (s *docxBackfillStub) convert(docxURL string, _ []byte) (json.RawMessage, []string, error) {
	s.calls[docxURL]++
	if err := s.failOn[docxURL]; err != nil {
		return nil, nil, err
	}
	blocks := s.blocks
	if blocks == nil {
		blocks = json.RawMessage(`[{"type":"paragraph","runs":[{"text":"补出来的正文"}]}]`)
	}
	return blocks, s.media, nil
}

// total 全部文件的转换次数合计。
func (s *docxBackfillStub) total() int {
	sum := 0
	for _, n := range s.calls {
		sum += n
	}
	return sum
}

// newDocxBackfillSvc 组装「真文件存储 + 补转替身」的服务。
func newDocxBackfillSvc(t *testing.T) (*Service, *gorm.DB, *docxBackfillStub) {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	fileSvc := filestore.NewFileStore("", storage.NewLocalStorage(t.TempDir()), zap.NewNop())
	stub := newDocxBackfillStub()
	// 转换必须同步：:memory: sqlite 每连接一个库，StartDocxConversion 起的后台 goroutine
	// 拿到的是空库（与 withStubDocxConversion 同一理由）。#3063 起定时发布路径也会补转，
	// 「调完 PublishDueScheduled 立刻读库」要可确定。
	svc := NewService(db, fileSvc, zap.NewNop(),
		WithDocxConverter(stub.convert), WithSynchronousDocxConversion())
	return svc, db, stub
}

// seedBackfillRow 直接建一行 featured_content（绕过服务层的归属门禁）。
// 存量文章的形状服务层造不出来：草稿态 docx、docx_url 为空串的历史行都得直接落库。
func seedBackfillRow(t *testing.T, db *gorm.DB, title, contentType, docxURL string, status int16) int {
	t.Helper()
	row := model.FeaturedContent{
		Title: title, Category: "industry", Language: "zh",
		ContentType: contentType, DocxURL: docxURL, Status: status,
	}
	if err := db.Create(&row).Error; err != nil {
		t.Fatalf("建内容行 %q 失败: %v", title, err)
	}
	return row.ContentID
}

func fakeDocxURL(name string) string {
	return "/static/uploads/" + filestore.FeaturedDocxDirPrefix + "/" + name
}

// outcomes 把报告摊成 content_id → 结果，便于逐篇断言。
func outcomes(report *DocxBackfillReport) map[int]DocxBackfillItem {
	out := make(map[int]DocxBackfillItem, len(report.Items))
	for _, item := range report.Items {
		out[item.ContentID] = item
	}
	return out
}

// runBackfill 跑一次写模式补转（onItem 只回传，不参与断言）。
func runBackfill(t *testing.T, svc *Service) *DocxBackfillReport {
	t.Helper()
	report, err := svc.BackfillDocxContents(DocxBackfillOptions{Write: true})
	if err != nil {
		t.Fatalf("补转整体不该失败（逐篇失败只进报告）: %v", err)
	}
	return report
}

// countDocxStatus 按状态统计转换行，用来验「跑完没有停在转换中」。
func countDocxStatus(t *testing.T, db *gorm.DB, status string) int64 {
	t.Helper()
	var n int64
	if err := db.Model(&model.FeaturedDocxConversion{}).Where("status = ?", status).Count(&n).Error; err != nil {
		t.Fatalf("统计 %q 状态失败: %v", status, err)
	}
	return n
}

// TestBackfillDocxSelectsPublishedDocxOnly AC1：只有「已发布 + docx + docx_url 非空」的进了名单。
// 草稿、markdown、docx 但没文件地址的历史行都不该被碰。
func TestBackfillDocxSelectsPublishedDocxOnly(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	published := seedBackfillRow(t, db, "已发布Word", FeaturedContentTypeDocx, fakeDocxURL("pub.docx"), 1)
	seedBackfillRow(t, db, "草稿Word", FeaturedContentTypeDocx, fakeDocxURL("draft.docx"), 0)
	seedBackfillRow(t, db, "已发布图文", FeaturedContentTypeMarkdown, "", 1)
	seedBackfillRow(t, db, "历史空地址", FeaturedContentTypeDocx, "", 1)
	seedBackfillRow(t, db, "历史空地址含空格", FeaturedContentTypeDocx, "   ", 1)

	report := runBackfill(t, svc)

	if len(report.Items) != 1 || report.Items[0].ContentID != published {
		t.Fatalf("选中 %d 篇（%v），期望只有 content_id=%d", len(report.Items), report.Items, published)
	}
	if report.Files != 1 {
		t.Errorf("files = %d，期望 1（一篇一个文件）", report.Files)
	}
	if report.Items[0].Outcome != DocxBackfillConverted {
		t.Errorf("结果 = %q，期望 converted", report.Items[0].Outcome)
	}
	if stub.total() != 1 {
		t.Errorf("转换了 %d 次，期望 1 次（草稿与图文都不该转）", stub.total())
	}
}

// TestBackfillDocxSkipsReadyAndIsIdempotent AC3：
// 第二遍必须空转——已就绪的不重转、转换行只有一条、文档内图片不多出一份。
func TestBackfillDocxSkipsReadyAndIsIdempotent(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	dir := t.TempDir()
	fileSvc := filestore.NewFileStore("", storage.NewLocalStorage(dir), zap.NewNop())
	const mediaSrc = "docx-media/abc.png"
	stub := newDocxBackfillStub()
	// 替身走生产那条「落盘 + 回填」的路：要验的正是「跑两遍落不落第二个文件」。
	stub.blocks = json.RawMessage(`[{"type":"image","src":"` + mediaSrc + `","alt":""}]`)
	convert := func(docxURL string, content []byte) (json.RawMessage, []string, error) {
		stub.calls[docxURL]++
		url, err := fileSvc.SaveDocxMedia(mediaSrc, []byte("png-bytes"), "image/png")
		if err != nil {
			return nil, nil, err
		}
		blocks, err := rewriteDocxMediaSrcs(stub.blocks, map[string]string{mediaSrc: url})
		if err != nil {
			return nil, nil, err
		}
		return blocks, []string{url}, nil
	}
	svc := NewService(db, fileSvc, zap.NewNop(), WithDocxConverter(convert))

	docxURL := fakeDocxURL("同图.docx")
	id := seedBackfillRow(t, db, "带图Word", FeaturedContentTypeDocx, docxURL, 1)

	first := runBackfill(t, svc)
	if first.Items[0].Outcome != DocxBackfillConverted || stub.total() != 1 {
		t.Fatalf("首跑 outcome=%q calls=%d，期望 converted 且转换 1 次", first.Items[0].Outcome, stub.total())
	}
	before := conversionRow(t, db, docxURL)

	second := runBackfill(t, svc)
	if item := outcomes(second)[id]; item.Outcome != DocxBackfillSkipped {
		t.Fatalf("第二遍 outcome = %q，期望 skipped", item.Outcome)
	}
	if second.Converted() != 0 || second.Skipped() != 1 {
		t.Errorf("第二遍 counted converted=%d skipped=%d，期望 0 / 1", second.Converted(), second.Skipped())
	}
	if stub.total() != 1 {
		t.Errorf("第二遍又转换了（累计 %d 次），已就绪的不该重转", stub.total())
	}

	after := conversionRow(t, db, docxURL)
	if after.Status != DocxConvertReady {
		t.Errorf("状态 = %q，期望 ready", after.Status)
	}
	if string(after.Blocks) != string(before.Blocks) {
		t.Errorf("第二遍把正文块改了\n前: %s\n后: %s", before.Blocks, after.Blocks)
	}
	var media []string
	if err := json.Unmarshal(after.Media, &media); err != nil {
		t.Fatalf("解析 media 失败: %v", err)
	}
	if len(media) != 1 {
		t.Errorf("media 有 %d 条，期望 1 条：%v", len(media), media)
	}
	entries, err := os.ReadDir(filepath.Join(dir, filestore.FeaturedDocxMediaDirPrefix))
	if err != nil {
		t.Fatalf("读图片目录失败: %v", err)
	}
	if len(entries) != 1 {
		t.Errorf("图片目录有 %d 个文件，期望 1 个（内容寻址的 key 不该多出一份）", len(entries))
	}
	var rows int64
	if err := db.Model(&model.FeaturedDocxConversion{}).Where("docx_url = ?", docxURL).Count(&rows).Error; err != nil {
		t.Fatalf("统计转换行失败: %v", err)
	}
	if rows != 1 {
		t.Errorf("同一文件有 %d 条转换行，期望 1 条", rows)
	}
}

// TestBackfillDocxIsolatesFailures AC5：一篇失败只影响自己，其余照转；
// 报告里能读到失败篇的 id、标题与原因。
func TestBackfillDocxIsolatesFailures(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	first := seedBackfillRow(t, db, "第一篇", FeaturedContentTypeDocx, fakeDocxURL("一.docx"), 1)
	brokenURL := fakeDocxURL("坏.docx")
	broken := seedBackfillRow(t, db, "坏文档", FeaturedContentTypeDocx, brokenURL, 1)
	third := seedBackfillRow(t, db, "第三篇", FeaturedContentTypeDocx, fakeDocxURL("三.docx"), 1)
	stub.failOn[brokenURL] = errors.New("LibreOffice 转换 docx 失败(rc=1)")

	report := runBackfill(t, svc)

	byID := outcomes(report)
	for _, id := range []int{first, third} {
		if byID[id].Outcome != DocxBackfillConverted {
			t.Errorf("content_id=%d outcome=%q，期望 converted（一篇失败不中断整批）", id, byID[id].Outcome)
		}
	}
	item, ok := byID[broken]
	if !ok {
		t.Fatalf("报告里没有失败那一篇（content_id=%d）", broken)
	}
	if item.Outcome != DocxBackfillFailed {
		t.Fatalf("失败篇 outcome = %q，期望 failed", item.Outcome)
	}
	if item.Reason != docxReasonDocumentInvalid {
		t.Errorf("失败原因 = %q，期望收成作者可读的 %q（原始错误只进日志）", item.Reason, docxReasonDocumentInvalid)
	}
	if item.Title != "坏文档" || item.DocxURL != brokenURL {
		t.Errorf("失败清单条目 = %+v，期望带标题与文件地址", item)
	}
	if report.Failed() != 1 || report.Converted() != 2 {
		t.Errorf("统计 failed=%d converted=%d，期望 1 / 2", report.Failed(), report.Converted())
	}
	if len(report.Failures()) != 1 || report.Failures()[0].ContentID != broken {
		t.Errorf("Failures() = %+v，期望只有 content_id=%d", report.Failures(), broken)
	}
	// 失败只落状态与原因，不写空正文块（读者端退回下载卡，不是读到空正文）。
	if row := conversionRow(t, db, brokenURL); row.Status != DocxConvertFailed || len(row.Blocks) != 0 {
		t.Errorf("失败行 status=%q blocks=%q，期望 failed 且无块", row.Status, row.Blocks)
	}
}

// TestBackfillDocxLeavesNothingPending AC2：跑完之后库里不许有「转换中」。
// 起点放一条 pending（模拟上一次上传任务被打断留下的），它必须被这次补转接手并落定。
func TestBackfillDocxLeavesNothingPending(t *testing.T) {
	svc, db, _ := newDocxBackfillSvc(t)

	stuckURL := fakeDocxURL("上次中断.docx")
	stuck := seedBackfillRow(t, db, "上次中断", FeaturedContentTypeDocx, stuckURL, 1)
	if err := svc.markDocxConversion(stuckURL, DocxConvertPending, "", nil, nil); err != nil {
		t.Fatalf("写 pending 失败: %v", err)
	}
	fresh := seedBackfillRow(t, db, "没转过", FeaturedContentTypeDocx, fakeDocxURL("新.docx"), 1)

	report := runBackfill(t, svc)

	if n := countDocxStatus(t, db, DocxConvertPending); n != 0 {
		t.Errorf("跑完还有 %d 条 pending，期望 0", n)
	}
	// 报告里的回读值必须与库一致：CLI 靠它决定退出码，两者分叉就等于退出码撒谎。
	if report.Pending != 0 {
		t.Errorf("报告 pending = %d，期望 0", report.Pending)
	}
	byID := outcomes(report)
	for _, id := range []int{stuck, fresh} {
		if byID[id].Outcome != DocxBackfillConverted {
			t.Errorf("content_id=%d outcome=%q，期望 converted", id, byID[id].Outcome)
		}
	}
	if row := conversionRow(t, db, stuckURL); row.Status != DocxConvertReady {
		t.Errorf("被接手的 pending 行 status = %q，期望 ready", row.Status)
	}
}

// TestBackfillDocxResumesAfterInterruption AC4：
// 中断过的批再跑一遍只补没成的那些，不从头上再来。
//
// 「中断」在库里的痕迹与「失败」同形（这一篇没有就绪产物）——命令从不先写 pending，
// 所以被 kill 掉也不会留下第五条状态。这里用「第一篇已就绪、第二篇失败」作为中断后的现场。
func TestBackfillDocxResumesAfterInterruption(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	doneURL := fakeDocxURL("已完成.docx")
	done := seedBackfillRow(t, db, "已完成", FeaturedContentTypeDocx, doneURL, 1)
	restURL := fakeDocxURL("没补完.docx")
	rest := seedBackfillRow(t, db, "没补完", FeaturedContentTypeDocx, restURL, 1)

	// 第一轮：第二篇坏掉（等价于进程在它身上被打断——它没有就绪产物）。
	stub.failOn[restURL] = errors.New("sidecar 超时")
	firstRound := runBackfill(t, svc)
	if firstRound.Failed() != 1 || firstRound.Converted() != 1 {
		t.Fatalf("第一轮 failed=%d converted=%d，期望 1 / 1", firstRound.Failed(), firstRound.Converted())
	}

	// 第二轮：sidecar 恢复，同一批再跑一遍。
	delete(stub.failOn, restURL)
	stub.calls[doneURL] = 0
	stub.calls[restURL] = 0
	secondRound := runBackfill(t, svc)

	if stub.calls[doneURL] != 0 {
		t.Errorf("重跑把已就绪的又转了一次（%d 次），期望 0", stub.calls[doneURL])
	}
	if stub.calls[restURL] != 1 {
		t.Errorf("重跑补了 %d 次没成的那篇，期望恰好 1 次", stub.calls[restURL])
	}
	byID := outcomes(secondRound)
	if byID[done].Outcome != DocxBackfillSkipped || byID[rest].Outcome != DocxBackfillConverted {
		t.Errorf("第二轮 outcome = %q / %q，期望 skipped / converted",
			byID[done].Outcome, byID[rest].Outcome)
	}
	if secondRound.Failed() != 0 {
		t.Errorf("第二轮 failed = %d，期望 0", secondRound.Failed())
	}
	for _, url := range []string{doneURL, restURL} {
		if row := conversionRow(t, db, url); row.Status != DocxConvertReady {
			t.Errorf("%s 最终 status = %q，期望 ready", url, row.Status)
		}
	}
}

// TestBackfillDocxDryRunWritesNothing 干跑只清点：不转换、不落图片、不建转换行。
func TestBackfillDocxDryRunWritesNothing(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	fresh := seedBackfillRow(t, db, "没转过", FeaturedContentTypeDocx, fakeDocxURL("新.docx"), 1)
	readyURL := fakeDocxURL("已就绪.docx")
	ready := seedBackfillRow(t, db, "已就绪", FeaturedContentTypeDocx, readyURL, 1)
	if err := svc.markDocxConversion(readyURL, DocxConvertReady, "", json.RawMessage("[]"), nil); err != nil {
		t.Fatalf("写 ready 失败: %v", err)
	}

	report, err := svc.BackfillDocxContents(DocxBackfillOptions{})
	if err != nil {
		t.Fatalf("干跑失败: %v", err)
	}
	if !report.DryRun {
		t.Error("报告没有标记为干跑")
	}
	if stub.total() != 0 {
		t.Errorf("干跑转换了 %d 次，期望 0", stub.total())
	}
	byID := outcomes(report)
	if byID[fresh].Outcome != DocxBackfillWouldConvert {
		t.Errorf("未转换篇 outcome = %q，期望 would-convert", byID[fresh].Outcome)
	}
	if byID[ready].Outcome != DocxBackfillSkipped {
		t.Errorf("已就绪篇 outcome = %q，期望 skipped", byID[ready].Outcome)
	}
	if n := countDocxStatus(t, db, DocxConvertPending) + countDocxStatus(t, db, DocxConvertReady); n != 1 {
		t.Errorf("干跑后共有 %d 条状态行，期望 1（只有原先那条 ready）", n)
	}
	if report.WouldConvert() != 1 || report.Converted() != 0 {
		t.Errorf("would-convert=%d converted=%d，期望 1 / 0", report.WouldConvert(), report.Converted())
	}
}

// TestBackfillDocxDedupesSharedFiles 同一份文件被多篇文章引用时只转一次：
// 转换是「这个文件」的函数，重复转只是把同一件事做两遍。
func TestBackfillDocxDedupesSharedFiles(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	shared := fakeDocxURL("共用.docx")
	first := seedBackfillRow(t, db, "第一篇引用", FeaturedContentTypeDocx, shared, 1)
	second := seedBackfillRow(t, db, "第二篇引用", FeaturedContentTypeDocx, shared, 1)

	report := runBackfill(t, svc)

	if stub.total() != 1 {
		t.Errorf("同一文件转换了 %d 次，期望 1 次", stub.total())
	}
	if report.Files != 1 || len(report.Items) != 2 {
		t.Errorf("files=%d items=%d，期望 1 / 2", report.Files, len(report.Items))
	}
	byID := outcomes(report)
	for _, id := range []int{first, second} {
		if byID[id].Outcome != DocxBackfillConverted {
			t.Errorf("content_id=%d outcome=%q，期望 converted（共用文件的两篇都算补上了）", id, byID[id].Outcome)
		}
	}
}

// TestBackfillDocxPicksUpScheduledPublish 定时发布到点后的那批由守护自己补转，
// 不再需要重跑本命令。
//
// #3063 之前这条测试锁的是反命题（PublishDueScheduled 不补转，靠重跑本命令接手）；
// 现在锁的是新语义：草稿态不转 → 到点后守护补转 → 本命令再来一遍是空转。
// 「已发布但始终没有转换行」的历史残行仍由本命令接手，那由
// TestBackfillDocxSelectsPublishedDocxOnly 等用例覆盖。
func TestBackfillDocxPicksUpScheduledPublish(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	// 定时中的 Word 草稿：status=0 且有排期。
	dueURL := fakeDocxURL("定时.docx")
	scheduled := seedBackfillRow(t, db, "定时发布", FeaturedContentTypeDocx, dueURL, 0)
	// 排期按 UTC 落库：与写入侧 parseFeaturedPublishTime 同一口径，也让 sqlite 的字符串比较
	// 与 Postgres 的时间比较同义（schedule_test.go 走的是 Product 路径，故那边不必显式写）。
	when := clock.Now().Add(-time.Minute).UTC()
	if err := svc.db.Model(&model.FeaturedContent{}).Where("content_id = ?", scheduled).
		Update("scheduled_at", when).Error; err != nil {
		t.Fatalf("写排期失败: %v", err)
	}

	// 草稿态不该被本命令碰到。
	if report := runBackfill(t, svc); len(report.Items) != 0 || stub.total() != 0 {
		t.Fatalf("草稿被补转了：items=%d calls=%d", len(report.Items), stub.total())
	}
	if row := svc.docxConversion(dueURL); row != nil {
		t.Fatalf("草稿态就建了转换行（state=%q）", row.Status)
	}

	// 守护到点翻成已发布，并在同一次 tick 里补转（#3063）。
	// now 传未来时刻，与 schedule_test.go 的既有写法同源（sqlite 的时区往返不参与判据）。
	if _, err := svc.PublishDueScheduled(context.Background(), clock.Now().Add(3*time.Hour)); err != nil {
		t.Fatalf("定时发布失败: %v", err)
	}
	if row := conversionRow(t, db, dueURL); row.Status != DocxConvertReady {
		t.Fatalf("到点后转换行 status = %q，期望 ready（定时发布要自己补转）", row.Status)
	}
	if stub.total() != 1 {
		t.Fatalf("转换器调用 %d 次，期望 1 次", stub.total())
	}

	// 再跑本命令：已就绪的一篇都不碰（补转只接手历史残行）。
	report := runBackfill(t, svc)
	if len(report.Items) != 1 || report.Items[0].ContentID != scheduled {
		t.Fatalf("补转命令名单不对：%+v", report.Items)
	}
	if report.Items[0].Outcome != DocxBackfillSkipped {
		t.Errorf("outcome = %q，期望 skipped（守护已经转过）", report.Items[0].Outcome)
	}
	if stub.total() != 1 {
		t.Errorf("补转命令又转了一次：calls=%d", stub.total())
	}
}
