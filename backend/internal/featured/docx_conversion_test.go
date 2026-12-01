package featured

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/filestore"
	"forklift-training/internal/model"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// docxFileBytes 上传用的假 docx 字节（ZIP 魔数开头，够真到能过扩展名以外的地方；不含控制字符字面量）。
var docxFileBytes = []byte("PK\x03\x04 fake docx")

// docxConversionStub 转换替身：计数 + 可切换失败，产物固定。
// 真转换要 LibreOffice（几十秒）且单测环境没有 Sidecar，故所有用例都走替身；
// 副作用面（落盘、回填 URL）由 filestore 自己的用例覆盖。
type docxConversionStub struct {
	calls   int
	urls    []string
	failErr error
	blocks  json.RawMessage
	media   []string
}

func (d *docxConversionStub) convert(docxURL string, _ []byte) (json.RawMessage, []string, error) {
	d.calls++
	d.urls = append(d.urls, docxURL)
	if d.failErr != nil {
		return nil, nil, d.failErr
	}
	blocks := d.blocks
	if blocks == nil {
		blocks = json.RawMessage(`[{"type":"paragraph","runs":[{"text":"正文第一段"}]}]`)
	}
	return blocks, d.media, nil
}

// newDocxConversionSvc 组装「真文件存储 + 转换替身 + 同步转换」的服务。
// 同步而非异步：:memory: sqlite 每连接一个库，后台 goroutine 拿到的是空库。
func newDocxConversionSvc(t *testing.T) (*Service, *gorm.DB, *docxConversionStub) {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	fileSvc := filestore.NewFileStore("", storage.NewLocalStorage(t.TempDir()), zap.NewNop())
	stub := &docxConversionStub{}
	svc := NewService(db, fileSvc, zap.NewNop(),
		WithDocxConverter(stub.convert), WithSynchronousDocxConversion())
	return svc, db, stub
}

func publishedStatus() *int16 {
	status := int16(1)
	return &status
}

func uploadDocx(t *testing.T, svc *Service, filename string) *FeaturedDocxUploadResult {
	t.Helper()
	res, err := svc.UploadDocx([]byte(docxFileBytes), filename)
	if err != nil {
		t.Fatalf("上传 docx 失败: %v", err)
	}
	return res
}

func conversionRow(t *testing.T, db *gorm.DB, docxURL string) *model.FeaturedDocxConversion {
	t.Helper()
	var row model.FeaturedDocxConversion
	if err := db.Where("docx_url = ?", docxURL).First(&row).Error; err != nil {
		t.Fatalf("读取转换记录失败: %v", err)
	}
	return &row
}

// TestUploadDocxReturnsPendingStatusAndStoresBlocks AC1 + AC2：
// 上传响应带回「转换中」，产物落库；公开详情一次带回状态与正文块。
func TestUploadDocxReturnsPendingStatusAndStoresBlocks(t *testing.T) {
	svc, db, stub := newDocxConversionSvc(t)

	res := uploadDocx(t, svc, "培训方案.docx")
	if res.DocxConvertStatus != DocxConvertPending {
		t.Errorf("上传响应 docx_convert_status = %q，期望 %q", res.DocxConvertStatus, DocxConvertPending)
	}
	if !strings.Contains(res.DocxURL, "/featured/docx/") || !strings.HasSuffix(res.DocxURL, ".docx") {
		t.Errorf("docx_url = %q，期望落在 featured/docx/ 且保留 .docx", res.DocxURL)
	}
	if stub.calls != 1 {
		t.Fatalf("上传触发转换 %d 次，期望 1 次", stub.calls)
	}

	row := conversionRow(t, db, res.DocxURL)
	if row.Status != DocxConvertReady {
		t.Errorf("转换后状态 = %q，期望 %q", row.Status, DocxConvertReady)
	}
	if len(row.Blocks) == 0 {
		t.Fatal("转换后未落正文块")
	}

	created, err := svc.Create(FeaturedContentInput{
		Title: "Word 文章", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: res.DocxURL, Status: publishedStatus(),
	})
	if err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}
	if created.DocxConvertStatus != DocxConvertReady || created.DocxBlocks == nil {
		t.Errorf("管理端详情 status=%q blocks=%v，期望 ready 且带块", created.DocxConvertStatus, created.DocxBlocks)
	}
	// 建行时已有转换记录，不得再转一次（AC4）。
	if stub.calls != 1 {
		t.Errorf("创建文章又触发转换，累计 %d 次，期望 1 次", stub.calls)
	}

	detail, err := svc.GetPublicDetail(created.ContentID, false)
	if err != nil {
		t.Fatalf("读公开详情失败: %v", err)
	}
	if detail.DocxConvertStatus != DocxConvertReady {
		t.Errorf("公开详情 docx_convert_status = %q，期望 ready", detail.DocxConvertStatus)
	}
	if detail.DocxBlocks == nil || len(detail.DocxBlocks.Blocks) == 0 {
		t.Fatalf("公开详情没带正文块（AC2 要求随详情一次到位）")
	}
	var blocks []map[string]any
	if err := json.Unmarshal(detail.DocxBlocks.Blocks, &blocks); err != nil {
		t.Fatalf("正文块不是合法 JSON 数组: %v", err)
	}
	if len(blocks) != 1 || blocks[0]["type"] != "paragraph" {
		t.Errorf("正文块 = %v，期望一节 paragraph", blocks)
	}
}

// TestDocxConversionStableWhenOnlyTitleChanges AC4：
// 只改标题、不带新文件 ⇒ 不重转，正文块与状态保持不变。
func TestDocxConversionStableWhenOnlyTitleChanges(t *testing.T) {
	svc, db, stub := newDocxConversionSvc(t)
	res := uploadDocx(t, svc, "方案.docx")
	created, err := svc.Create(FeaturedContentInput{
		Title: "原标题", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: res.DocxURL,
	})
	if err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}
	before := conversionRow(t, db, res.DocxURL)

	title := "改过的标题"
	updated, err := svc.Update(created.ContentID, FeaturedContentUpdateInput{Title: &title})
	if err != nil {
		t.Fatalf("改标题失败: %v", err)
	}
	if stub.calls != 1 {
		t.Errorf("只改标题触发了重转，累计 %d 次，期望 1 次", stub.calls)
	}
	after := conversionRow(t, db, res.DocxURL)
	if string(before.Blocks) != string(after.Blocks) {
		t.Error("只改标题后正文块被改动")
	}
	if before.AttemptedAt == nil || after.AttemptedAt == nil || !before.AttemptedAt.Equal(*after.AttemptedAt) {
		t.Error("只改标题后最近尝试时间被改动（说明重转过）")
	}
	if updated.DocxConvertStatus != DocxConvertReady {
		t.Errorf("改标题后状态 = %q，期望 ready", updated.DocxConvertStatus)
	}
}

// TestDocxConversionRetriggersWhenFileReplaced AC5：
// 重传新文件（URL 变了）触发一次重转，旧文件记录清掉，不留中间态。
func TestDocxConversionRetriggersWhenFileReplaced(t *testing.T) {
	svc, db, stub := newDocxConversionSvc(t)
	first := uploadDocx(t, svc, "第一版.docx")
	created, err := svc.Create(FeaturedContentInput{
		Title: "方案", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: first.DocxURL,
	})
	if err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}

	second := uploadDocx(t, svc, "第二版.docx")
	if stub.calls != 2 {
		t.Fatalf("重传新文件后累计转换 %d 次，期望 2 次", stub.calls)
	}
	if second.DocxURL == first.DocxURL {
		t.Fatal("重传新文件拿到了同一个 URL（应生成不可变新键）")
	}

	newURL := second.DocxURL
	updated, err := svc.Update(created.ContentID, FeaturedContentUpdateInput{DocxURL: &newURL})
	if err != nil {
		t.Fatalf("换文件失败: %v", err)
	}
	if updated.DocxURL != newURL {
		t.Errorf("docx_url = %q，期望 %q", updated.DocxURL, newURL)
	}
	if updated.DocxConvertStatus != DocxConvertReady || updated.DocxBlocks == nil {
		t.Errorf("换文件后 status=%q blocks=%v，期望 ready 且带块", updated.DocxConvertStatus, updated.DocxBlocks)
	}
	var oldCount int64
	if err := db.Model(&model.FeaturedDocxConversion{}).
		Where("docx_url = ?", first.DocxURL).Count(&oldCount).Error; err != nil {
		t.Fatalf("统计旧记录失败: %v", err)
	}
	if oldCount != 0 {
		t.Errorf("旧文件转换记录还有 %d 条，期望清空", oldCount)
	}
	if row := conversionRow(t, db, newURL); row.Status != DocxConvertReady {
		t.Errorf("新文件状态 = %q，期望 ready（不能停在转换中）", row.Status)
	}
	// 切回 markdown 时 docx_url 清空，转换记录也随之清掉，避免状态漂移。
	markdown := FeaturedContentTypeMarkdown
	if _, err := svc.Update(created.ContentID, FeaturedContentUpdateInput{ContentType: &markdown}); err != nil {
		t.Fatalf("切回 markdown 失败: %v", err)
	}
	if err := db.Model(&model.FeaturedDocxConversion{}).
		Where("docx_url = ?", newURL).Count(&oldCount).Error; err != nil {
		t.Fatalf("统计记录失败: %v", err)
	}
	if oldCount != 0 {
		t.Errorf("切回 markdown 后仍留 %d 条转换记录", oldCount)
	}
}

// TestDocxConversionFailureKeepsBlocksAndOriginal AC6：
// 重转失败只写状态与原因，上一版正文块与原文地址都不动；公开详情照常可读。
func TestDocxConversionFailureKeepsBlocksAndOriginal(t *testing.T) {
	svc, db, stub := newDocxConversionSvc(t)
	res := uploadDocx(t, svc, "方案.docx")
	created, err := svc.Create(FeaturedContentInput{
		Title: "方案", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: res.DocxURL, Status: publishedStatus(),
	})
	if err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}
	before := conversionRow(t, db, res.DocxURL)

	stub.failErr = errors.New("LibreOffice 转换 docx 失败(rc=1)")
	if status := svc.StartDocxConversion(res.DocxURL, nil); status != DocxConvertPending {
		t.Errorf("重转开始时的状态 = %q，期望 %q", status, DocxConvertPending)
	}
	after := conversionRow(t, db, res.DocxURL)
	if after.Status != DocxConvertFailed {
		t.Fatalf("重转失败后状态 = %q，期望 %q", after.Status, DocxConvertFailed)
	}
	if after.Error != docxReasonDocumentInvalid {
		t.Errorf("失败原因 = %q，期望收成作者可读的 %q", after.Error, docxReasonDocumentInvalid)
	}
	if string(after.Blocks) != string(before.Blocks) {
		t.Error("重转失败把上一版正文块覆盖掉了（作者会看到空白）")
	}

	detail, err := svc.GetPublicDetail(created.ContentID, false)
	if err != nil {
		t.Fatalf("失败状态下读公开详情报错: %v", err)
	}
	if detail.DocxURL != res.DocxURL {
		t.Errorf("失败状态下 docx_url = %q，期望保留原文地址可下载", detail.DocxURL)
	}
	if detail.DocxConvertStatus != DocxConvertFailed {
		t.Errorf("公开详情状态 = %q，期望 failed", detail.DocxConvertStatus)
	}
	// 库里的旧产物留着（重转失败不毁上一版，作者还能再试），但读者端不下发：
	// 状态说失败、正文却照旧可读，等于让渲染件在一个自相矛盾的输入上做选择。
	if detail.DocxBlocks != nil {
		t.Error("失败状态下公开详情仍下发了正文块，读者端应退回 docx 卡")
	}
	admin, err := svc.AdminDetail(created.ContentID)
	if err != nil {
		t.Fatalf("管理端详情报错: %v", err)
	}
	if admin.DocxConvertError == "" || admin.DocxConvertAttemptedAt == nil {
		t.Errorf("管理端 detail error=%q attempted_at=%v，期望失败原因与尝试时间都可见",
			admin.DocxConvertError, admin.DocxConvertAttemptedAt)
	}
}

// TestPublicDetailNeverTriggersConversion AC8：
// 读者请求路径上不转换，即便这篇文章的 docx 还没有任何转换记录。
func TestPublicDetailNeverTriggersConversion(t *testing.T) {
	svc, db, stub := newDocxConversionSvc(t)
	res := uploadDocx(t, svc, "方案.docx")
	created, err := svc.Create(FeaturedContentInput{
		Title: "方案", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: res.DocxURL, Status: publishedStatus(),
	})
	if err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}
	// 抹掉转换记录，模拟 #2974 之前的存量文章。
	if err := db.Where("docx_url = ?", res.DocxURL).Delete(&model.FeaturedDocxConversion{}).Error; err != nil {
		t.Fatalf("删除转换记录失败: %v", err)
	}
	stub.calls = 0

	detail, err := svc.GetPublicDetail(created.ContentID, false)
	if err != nil {
		t.Fatalf("读公开详情失败: %v", err)
	}
	if stub.calls != 0 {
		t.Errorf("读者读详情触发了 %d 次转换（AC8 要求永不触发）", stub.calls)
	}
	if detail.DocxConvertStatus != "" || detail.DocxBlocks != nil {
		t.Errorf("无转换记录时 status=%q blocks=%v，期望空（读者端沿用 docx 卡）",
			detail.DocxConvertStatus, detail.DocxBlocks)
	}
	if detail.DocxURL != res.DocxURL {
		t.Errorf("无转换记录时 docx_url = %q，期望仍是原文地址", detail.DocxURL)
	}
}

// TestAdminListCarriesDocxConversionStatus AC1：
// 管理端列表每行带转换状态与失败原因；markdown 行没有状态。
func TestAdminListCarriesDocxConversionStatus(t *testing.T) {
	svc, db, _ := newDocxConversionSvc(t)
	ready := uploadDocx(t, svc, "已就绪.docx")
	if _, err := svc.Create(FeaturedContentInput{
		Title: "已就绪", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: ready.DocxURL,
	}); err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}
	failed := uploadDocx(t, svc, "失败.docx")
	if _, err := svc.Create(FeaturedContentInput{
		Title: "失败", Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: failed.DocxURL,
	}); err != nil {
		t.Fatalf("创建 docx 文章失败: %v", err)
	}
	if err := svc.markDocxConversion(failed.DocxURL, DocxConvertFailed, "文件损坏", nil, nil); err != nil {
		t.Fatalf("写失败状态失败: %v", err)
	}
	if _, err := svc.Create(FeaturedContentInput{
		Title: "图文", Category: "industry", Content: "# 正文",
	}); err != nil {
		t.Fatalf("创建 markdown 文章失败: %v", err)
	}
	var markdownCount int64
	if err := db.Model(&model.FeaturedContent{}).Where("content_type = ?", FeaturedContentTypeMarkdown).
		Count(&markdownCount).Error; err != nil || markdownCount != 1 {
		t.Fatalf("markdown 文章数 = %d, err=%v", markdownCount, err)
	}

	page, err := svc.AdminList(1, 10, FeaturedAdminListQuery{})
	if err != nil {
		t.Fatalf("读管理端列表失败: %v", err)
	}
	statusByTitle := map[string]string{}
	errorByTitle := map[string]string{}
	for _, item := range page.Items {
		statusByTitle[item.Title] = item.DocxConvertStatus
		errorByTitle[item.Title] = item.DocxConvertError
	}
	if statusByTitle["已就绪"] != DocxConvertReady {
		t.Errorf("已就绪行状态 = %q，期望 ready", statusByTitle["已就绪"])
	}
	if statusByTitle["失败"] != DocxConvertFailed || errorByTitle["失败"] != "文件损坏" {
		t.Errorf("失败行 status=%q error=%q，期望 failed + 原因", statusByTitle["失败"], errorByTitle["失败"])
	}
	if statusByTitle["图文"] != "" {
		t.Errorf("markdown 行状态 = %q，期望空", statusByTitle["图文"])
	}
}

// TestRewriteDocxMediaSrcs 图片地址回填只换命中的 src，未知块与未命中的地址原样带走。
func TestRewriteDocxMediaSrcs(t *testing.T) {
	raw := json.RawMessage(`[
		{"type":"image","src":"docx-media/a.png","alt":"图一"},
		{"type":"table","rows":[[{"blocks":[{"type":"image","src":"docx-media/b.png","alt":""}]}]]},
		{"type":"image","src":"https://cdn.example.com/c.png","alt":"外链"}
	]`)
	out, err := rewriteDocxMediaSrcs(raw, map[string]string{
		"docx-media/a.png": "/static/uploads/featured/docx-media/a.png",
		"docx-media/b.png": "/static/uploads/featured/docx-media/b.png",
	})
	if err != nil {
		t.Fatalf("回填图片地址失败: %v", err)
	}
	got := string(out)
	for _, want := range []string{
		`"src":"/static/uploads/featured/docx-media/a.png"`,
		`"src":"/static/uploads/featured/docx-media/b.png"`,
		`"src":"https://cdn.example.com/c.png"`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("回填后缺少 %s\n实际: %s", want, got)
		}
	}
	if strings.Contains(got, `"src":"docx-media/`) {
		t.Errorf("块里仍留着相对地址: %s", got)
	}

	// 空映射原样返回（不解析、不重排）。
	if out, err := rewriteDocxMediaSrcs(raw, nil); err != nil || string(out) != string(raw) {
		t.Errorf("空映射应原样返回，err=%v out=%s", err, out)
	}
}
