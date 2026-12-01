// 管理端「按转换状态筛选 + 批量/单篇重转」（#2980）的行为例。
//
// 只断言外部行为：哪些行被筛出来、重转两次之后读到什么、一篇失败时其余篇怎样。
// 转换器走替身（同 docx_conversion_test.go）：真转换要 Sidecar + LibreOffice。
package featured

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/authz"
	"forklift-training/internal/config"
	"forklift-training/internal/filestore"
	"forklift-training/internal/middleware"
	"forklift-training/internal/model"
	"forklift-training/internal/security"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// seedDocxArticle 上传一个 docx 并建成 docx 文章，返回 (内容 ID, 文件 URL)。
func seedDocxArticle(t *testing.T, svc *Service, title, filename string) (int, string) {
	t.Helper()
	res := uploadDocx(t, svc, filename)
	created, err := svc.Create(FeaturedContentInput{
		Title: title, Category: "industry",
		ContentType: FeaturedContentTypeDocx, DocxURL: res.DocxURL,
	})
	if err != nil {
		t.Fatalf("创建 docx 文章 %q 失败: %v", title, err)
	}
	return created.ContentID, res.DocxURL
}

// seedMarkdownArticle 建一篇 markdown 文章（没有转换记录，任何转换状态过滤都不该命中它）。
func seedMarkdownArticle(t *testing.T, svc *Service, title string) int {
	t.Helper()
	created, err := svc.Create(FeaturedContentInput{
		Title: title, Category: "industry", Content: "# 正文",
	})
	if err != nil {
		t.Fatalf("创建 markdown 文章 %q 失败: %v", title, err)
	}
	return created.ContentID
}

// adminListByConvertStatus 按转换状态读一页管理端列表（其余过滤轴留空）。
func adminListByConvertStatus(t *testing.T, svc *Service, status string) FeaturedContentAdminPageResult {
	t.Helper()
	page, err := svc.AdminList(1, 20, FeaturedAdminListQuery{DocxConvertStatus: status})
	if err != nil {
		t.Fatalf("docx_convert_status=%q 过滤失败: %v", status, err)
	}
	return page
}

func contentIDsOf(items []FeaturedContentAdminListDTO) []int {
	ids := make([]int, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.ContentID)
	}
	return ids
}

// TestAdminListDocxConvertStatusFilter AC1（筛得出来 / 筛得准）：
// 三条状态各命中自己那一行；markdown 行与「没有转换记录的 docx 行」任何状态都不命中。
func TestAdminListDocxConvertStatusFilter(t *testing.T) {
	svc, _, _ := newDocxConversionSvc(t)

	readyID, _ := seedDocxArticle(t, svc, "已就绪", "就绪.docx")
	failedID, failedURL := seedDocxArticle(t, svc, "失败", "失败.docx")
	if err := svc.markDocxConversion(failedURL, DocxConvertFailed, "文件损坏", nil, nil); err != nil {
		t.Fatalf("写失败状态失败: %v", err)
	}
	pendingID, pendingURL := seedDocxArticle(t, svc, "转换中", "进行中.docx")
	if err := svc.markDocxConversion(pendingURL, DocxConvertPending, "", nil, nil); err != nil {
		t.Fatalf("写转换中状态失败: %v", err)
	}
	markdownID := seedMarkdownArticle(t, svc, "图文")
	// 存量 docx（还没有转换记录）：「未转换」不是三档之一，不该被任何状态筛出来。
	legacyID, legacyURL := seedDocxArticle(t, svc, "存量未转换", "存量.docx")
	svc.dropDocxConversion(legacyURL)

	cases := []struct {
		status string
		want   []int
	}{
		{"", []int{readyID, failedID, pendingID, markdownID, legacyID}},
		{DocxConvertReady, []int{readyID}},
		{DocxConvertFailed, []int{failedID}},
		{DocxConvertPending, []int{pendingID}},
	}
	for _, c := range cases {
		page := adminListByConvertStatus(t, svc, c.status)
		got := contentIDsOf(page.Items)
		if len(page.Items) != len(c.want) || page.Total != int64(len(c.want)) {
			t.Fatalf("status=%q 命中 %d 行（total=%d），期望 %d 行：%v",
				c.status, len(page.Items), page.Total, len(c.want), got)
		}
		seen := map[int]bool{}
		for _, id := range got {
			seen[id] = true
		}
		for _, id := range c.want {
			if !seen[id] {
				t.Errorf("status=%q 漏了 content_id=%d（实际 %v）", c.status, id, got)
			}
		}
	}
}

// TestAdminListDocxConvertStatusFilterPaging 过滤条件对**分页计数**同样生效：
// total 必须按同一条件算，否则前端会出现「总数 3 但只有 1 行、翻页 2、3 全是空」。
func TestAdminListDocxConvertStatusFilterPaging(t *testing.T) {
	svc, _, _ := newDocxConversionSvc(t)
	for _, title := range []string{"失败一", "失败二", "失败三"} {
		_, url := seedDocxArticle(t, svc, title, title+".docx")
		if err := svc.markDocxConversion(url, DocxConvertFailed, "损坏", nil, nil); err != nil {
			t.Fatalf("写失败状态失败: %v", err)
		}
	}
	seedDocxArticle(t, svc, "已就绪", "好.docx")

	first, err := svc.AdminList(1, 2, FeaturedAdminListQuery{DocxConvertStatus: DocxConvertFailed})
	if err != nil {
		t.Fatalf("分页过滤失败: %v", err)
	}
	if first.Total != 3 {
		t.Errorf("total = %d，期望 3（计数与页面用同一条件）", first.Total)
	}
	if len(first.Items) != 2 {
		t.Errorf("第一页 %d 行，期望 2 行", len(first.Items))
	}
	second, err := svc.AdminList(2, 2, FeaturedAdminListQuery{DocxConvertStatus: DocxConvertFailed})
	if err != nil {
		t.Fatalf("第二页过滤失败: %v", err)
	}
	if len(second.Items) != 1 || second.Total != 3 {
		t.Errorf("第二页 %d 行 total=%d，期望 1 行 total=3", len(second.Items), second.Total)
	}
}

// TestAdminListDocxConvertStatusFilterRejectsUnknown 非法取值是具名事实（由 handler 落 400），
// 不静默当成「全部」—— 静默回落会让作者以为筛过了，其实看到的是全部。
func TestAdminListDocxConvertStatusFilterRejectsUnknown(t *testing.T) {
	svc, _, _ := newDocxConversionSvc(t)
	if _, err := svc.AdminList(1, 20, FeaturedAdminListQuery{DocxConvertStatus: "bogus"}); !errors.Is(err, ErrFeaturedDocxConvertStatusInvalid) {
		t.Fatalf("非法转换状态过滤应返回 ErrFeaturedDocxConvertStatusInvalid，got %v", err)
	}
}

// TestReconvertIsIdempotent AC5：同一篇连续重转两次，产物与状态一致、不产生重复行。
func TestReconvertIsIdempotent(t *testing.T) {
	svc, db, stub := newDocxConversionSvc(t)
	id, docxURL := seedDocxArticle(t, svc, "方案", "方案.docx")
	first := conversionRow(t, db, docxURL)

	for i := 0; i < 2; i++ {
		res, err := svc.ReconvertDocxContents([]int{id})
		if err != nil {
			t.Fatalf("第 %d 次重转失败: %v", i+1, err)
		}
		if len(res.Results) != 1 || res.Results[0].DocxConvertError != "" {
			t.Fatalf("第 %d 次重转结果 = %+v，期望一条成功", i+1, res.Results)
		}
	}
	if stub.calls != 3 {
		t.Errorf("累计转换 %d 次，期望 3 次（上传 1 + 重转 2）", stub.calls)
	}

	after := conversionRow(t, db, docxURL)
	if after.Status != DocxConvertReady {
		t.Errorf("两次重转后状态 = %q，期望 ready", after.Status)
	}
	if string(after.Blocks) != string(first.Blocks) {
		t.Errorf("两次重转后正文块变了\n前: %s\n后: %s", first.Blocks, after.Blocks)
	}
	var rows int64
	if err := db.Model(&model.FeaturedDocxConversion{}).Where("docx_url = ?", docxURL).Count(&rows).Error; err != nil {
		t.Fatalf("统计转换记录失败: %v", err)
	}
	if rows != 1 {
		t.Errorf("同一文件有 %d 条转换记录，期望 1 条（重转是覆盖不是新建）", rows)
	}
}

// TestReconvertDoesNotDuplicateMedia AC5 的图片半边：文档内图片按内容寻址落盘，
// 重转两次只应留下**一个**文件，块里指向同一个 URL。
func TestReconvertDoesNotDuplicateMedia(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	dir := t.TempDir()
	fileSvc := filestore.NewFileStore("", storage.NewLocalStorage(dir), zap.NewNop())
	const mediaSrc = "docx-media/abc.png"
	svc := NewService(db, fileSvc, zap.NewNop(),
		WithDocxConverter(func(string, []byte) (json.RawMessage, []string, error) {
			url, err := fileSvc.SaveDocxMedia(mediaSrc, []byte("png-bytes"), "image/png")
			if err != nil {
				return nil, nil, err
			}
			blocks, err := rewriteDocxMediaSrcs(
				json.RawMessage(`[{"type":"image","src":"`+mediaSrc+`","alt":""}]`),
				map[string]string{mediaSrc: url},
			)
			if err != nil {
				return nil, nil, err
			}
			return blocks, []string{url}, nil
		}), WithSynchronousDocxConversion())

	id, docxURL := seedDocxArticle(t, svc, "带图", "带图.docx")
	for i := 0; i < 2; i++ {
		if _, err := svc.ReconvertDocxContents([]int{id}); err != nil {
			t.Fatalf("第 %d 次重转失败: %v", i+1, err)
		}
	}

	// 替身走的是生产那条「落盘 + 回填」的路（见 convertDocxViaSidecar）：
	// 这里要验的正是「同一张图重转两次落不落第二个文件」，绕过回填就验不到。
	entries, err := os.ReadDir(filepath.Join(dir, filestore.FeaturedDocxMediaDirPrefix))
	if err != nil {
		t.Fatalf("读图片目录失败: %v", err)
	}
	if len(entries) != 1 {
		t.Errorf("图片目录里有 %d 个文件，期望 1 个（key 是内容寻址的，重转不该多出一份）", len(entries))
	}
	row := conversionRow(t, db, docxURL)
	var media []string
	if err := json.Unmarshal(row.Media, &media); err != nil {
		t.Fatalf("解析 media 失败: %v", err)
	}
	if len(media) != 1 {
		t.Errorf("media 有 %d 条，期望 1 条：%v", len(media), media)
	}
	if !strings.Contains(string(row.Blocks), "/"+filestore.FeaturedDocxMediaDirPrefix+"/") {
		t.Errorf("正文块里的图片地址没回填成公开 URL: %s", row.Blocks)
	}

	// 原文也不该多出一份：重转读的是既有 URL，不重新落盘（Save 是按时间戳命名的，
	// 一旦重转走了上传路径，两次重转就会留下两个 .docx）。
	docxFiles, err := os.ReadDir(filepath.Join(dir, filestore.FeaturedDocxDirPrefix))
	if err != nil {
		t.Fatalf("读原文目录失败: %v", err)
	}
	if len(docxFiles) != 1 {
		t.Errorf("原文目录里有 %d 个文件，期望 1 个（重转不重新上传）", len(docxFiles))
	}
}

// TestReconvertReplacesBlocksForReaders AC4：重转成功后正文块换成最新产物，读者端读到新版本。
func TestReconvertReplacesBlocksForReaders(t *testing.T) {
	svc, _, stub := newDocxConversionSvc(t)
	id, _ := seedDocxArticle(t, svc, "方案", "方案.docx")
	if _, err := svc.Publish(id, nil); err != nil {
		t.Fatalf("发布失败: %v", err)
	}
	before, err := svc.GetPublicDetail(id, false)
	if err != nil {
		t.Fatalf("读公开详情失败: %v", err)
	}

	stub.blocks = json.RawMessage(`[{"type":"paragraph","runs":[{"text":"第二版正文"}]}]`)
	if _, err := svc.ReconvertDocxContents([]int{id}); err != nil {
		t.Fatalf("重转失败: %v", err)
	}

	after, err := svc.GetPublicDetail(id, false)
	if err != nil {
		t.Fatalf("重转后读公开详情失败: %v", err)
	}
	if after.DocxBlocks == nil {
		t.Fatal("重转后读者端没有正文块")
	}
	if !strings.Contains(string(after.DocxBlocks.Blocks), "第二版正文") {
		t.Errorf("读者端读到的还是旧产物: %s", after.DocxBlocks.Blocks)
	}
	if string(before.DocxBlocks.Blocks) == string(after.DocxBlocks.Blocks) {
		t.Error("重转后正文块没变（旧产物没被替换）")
	}
}

// TestReconvertFailureKeepsPreviousBlocksAndSource AC6：
// 重转失败只落状态与原因，上一版正文块与原文地址都不动，原文仍可下载。
func TestReconvertFailureKeepsPreviousBlocksAndSource(t *testing.T) {
	svc, db, stub := newDocxConversionSvc(t)
	id, docxURL := seedDocxArticle(t, svc, "方案", "方案.docx")
	before := conversionRow(t, db, docxURL)

	stub.failErr = errors.New("LibreOffice 转换 docx 失败(rc=1)")
	res, err := svc.ReconvertDocxContents([]int{id})
	if err != nil {
		t.Fatalf("重转调用本身不该报错（失败逐条回执）: %v", err)
	}
	if len(res.Results) != 1 {
		t.Fatalf("结果 %d 条，期望 1 条", len(res.Results))
	}

	after := conversionRow(t, db, docxURL)
	if after.Status != DocxConvertFailed {
		t.Fatalf("重转失败后状态 = %q，期望 failed", after.Status)
	}
	if !strings.Contains(after.Error, "LibreOffice") {
		t.Errorf("失败原因 = %q，期望带底层原因（作者可见）", after.Error)
	}
	if string(after.Blocks) != string(before.Blocks) {
		t.Error("重转失败把上一版正文块覆盖掉了")
	}
	detail, err := svc.AdminDetail(id)
	if err != nil {
		t.Fatalf("管理端详情报错: %v", err)
	}
	if detail.DocxURL != docxURL {
		t.Errorf("docx_url = %q，期望原样保留 %q（原文要能继续下载）", detail.DocxURL, docxURL)
	}
	if detail.DocxConvertError == "" {
		t.Error("管理端详情没有失败原因，作者看不到为什么失败")
	}
	// 原文文件仍在（重转不删源文件）。
	if _, _, err := svc.fileSvc.Read(docxURL); err != nil {
		t.Errorf("重转失败后原文读不出来: %v", err)
	}
}

// TestReconvertBatchIsolatesFailures AC2 + AC7：一篇失败不中断整批，逐篇回执各自的结果。
func TestReconvertBatchIsolatesFailures(t *testing.T) {
	svc, _, stub := newDocxConversionSvc(t)
	ok1, _ := seedDocxArticle(t, svc, "第一篇", "一.docx")
	ok2, _ := seedDocxArticle(t, svc, "第二篇", "二.docx")
	markdown := seedMarkdownArticle(t, svc, "图文")
	stub.calls = 0

	res, err := svc.ReconvertDocxContents([]int{ok1, 999999, markdown, ok2})
	if err != nil {
		t.Fatalf("批量重转整体不该失败: %v", err)
	}
	if len(res.Results) != 4 {
		t.Fatalf("回执 %d 条，期望 4 条（逐篇一条，含失败的）", len(res.Results))
	}
	byID := map[int]FeaturedReconvertItemDTO{}
	for _, item := range res.Results {
		byID[item.ContentID] = item
	}
	for _, id := range []int{ok1, ok2} {
		item, hit := byID[id]
		if !hit {
			t.Fatalf("回执里没有 content_id=%d", id)
		}
		if item.DocxConvertError != "" || item.DocxConvertStatus != DocxConvertPending {
			t.Errorf("content_id=%d 期望已触发（pending、无原因），got %+v", id, item)
		}
	}
	if item := byID[999999]; item.DocxConvertError == "" {
		t.Errorf("不存在的 id 没有回执原因：%+v", item)
	}
	if item := byID[markdown]; item.DocxConvertError == "" {
		t.Errorf("markdown 文章没有回执原因：%+v", item)
	}
	if stub.calls != 2 {
		t.Errorf("整批触发了 %d 次转换，期望 2 次（失败的 id 不消耗转换）", stub.calls)
	}
}

// TestReconvertRejectsEmptyList 空列表是客户端搞错了，不静默回 200 空结果。
func TestReconvertRejectsEmptyList(t *testing.T) {
	svc, _, _ := newDocxConversionSvc(t)
	if _, err := svc.ReconvertDocxContents(nil); !errors.Is(err, ErrFeaturedReconvertIDsInvalid) {
		t.Fatalf("空列表应返回 ErrFeaturedReconvertIDsInvalid，got %v", err)
	}
}

// TestReconvertDeduplicatesIDs 同一 id 传两次只触发一次转换（回执也只留一条）。
func TestReconvertDeduplicatesIDs(t *testing.T) {
	svc, _, stub := newDocxConversionSvc(t)
	id, _ := seedDocxArticle(t, svc, "方案", "方案.docx")
	stub.calls = 0

	res, err := svc.ReconvertDocxContents([]int{id, id})
	if err != nil {
		t.Fatalf("重转失败: %v", err)
	}
	if len(res.Results) != 1 {
		t.Errorf("回执 %d 条，期望 1 条（重复 id 合并）", len(res.Results))
	}
	if stub.calls != 1 {
		t.Errorf("触发了 %d 次转换，期望 1 次", stub.calls)
	}
}

// TestReconvertRouteIsRegistered 新端点必须真的挂在管理端组下（未认证回 401 而不是 404）。
func TestReconvertRouteIsRegistered(t *testing.T) {
	testutil.SetTestGinMode()
	db := testutil.NewMemoryDB(t)
	r := newFeaturedContractEnv(t, db)
	rec := testutil.CodeAuthRequest(r, "POST", "/api/admin/featured-content/reconvert",
		map[string]interface{}{"content_ids": []int{1}}, "")
	if rec.Code == 404 {
		t.Fatal("POST /api/admin/featured-content/reconvert 未注册（404）")
	}
	if rec.Code != 401 {
		t.Fatalf("未认证访问应 401，got %d: %s", rec.Code, rec.Body.String())
	}
}

// newFeaturedFileStore 给「要真跑上传」的用例一份临时本地存储（图片/原文都落 TempDir）。
func newFeaturedFileStore(t *testing.T) *filestore.FileStore {
	t.Helper()
	return filestore.NewFileStore("", storage.NewLocalStorage(t.TempDir()), zap.NewNop())
}

// featuredCapResolver 管理端能力解析源的测试替身：一切管理员都持有「内容精选管理」能力。
// 真实现要查角色表（admin.Service.AdminCapabilities），本用例验的是端点接线而不是授权。
type featuredCapResolver struct{}

func (featuredCapResolver) AdminCapabilities(int) (map[authz.Capability]struct{}, bool, error) {
	return map[authz.Capability]struct{}{authz.CapFeaturedManage: {}}, true, nil
}

// newAdminFeaturedEnv 装配「带 admin 令牌 + 能力位」的精选测试路由（HTTP 面的用例用）。
// 与 newFeaturedContractEnv 的差别只是补了令牌与能力解析源：那一条走公开读面，这里走管理端。
func newAdminFeaturedEnv(t *testing.T, db *gorm.DB) (*gin.Engine, string) {
	t.Helper()
	testutil.SetTestGinMode()
	cfg := &config.Config{}
	logger := zap.NewNop()
	sess := security.SessionFromConfigWithBlacklist(cfg, testutil.NewValueBlacklist())
	fileSvc := filestore.NewFileStore(cfg.LibreOfficeSidecarURL, nil, logger)
	svc := NewService(db, fileSvc, logger, withStubDocxConversion())
	token, err := sess.Issue(1, "admin", "admin")
	if err != nil {
		t.Fatalf("签发 admin token 失败: %v", err)
	}
	r := gin.New()
	r.Use(middleware.AdminCapabilityResolver(featuredCapResolver{}))
	RegisterRoutes(r.Group("/api"), sess, svc, fileSvc,
		func(c *gin.Context, _ *filestore.FileStore, _ func([]byte, string) (string, error)) {
			c.Status(http.StatusInternalServerError)
		})
	return r, token
}

// TestAdminListDocxConvertStatusFilterHTTP AC1 的 HTTP 半边：
// 非法取值 400 且带具名句子；合法取值走通并真的收窄结果。
func TestAdminListDocxConvertStatusFilterHTTP(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	svc := NewService(db, newFeaturedFileStore(t), zap.NewNop(), withStubDocxConversion())
	_, _ = seedDocxArticle(t, svc, "就绪", "就绪.docx")
	failedID, failedURL := seedDocxArticle(t, svc, "失败", "失败.docx")
	if err := svc.markDocxConversion(failedURL, DocxConvertFailed, "文件损坏", nil, nil); err != nil {
		t.Fatalf("写失败状态失败: %v", err)
	}
	r, token := newAdminFeaturedEnv(t, db)

	bad := testutil.DoWithToken(t, r, token, "GET", "/api/admin/featured-contents?docx_convert_status=bogus", nil)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("非法转换状态过滤应 400，got %d: %s", bad.Code, bad.Body.String())
	}
	if !strings.Contains(bad.Body.String(), "转换状态过滤无效") {
		t.Errorf("400 正文没带具名句子: %s", bad.Body.String())
	}

	ok := testutil.DoWithToken(t, r, token, "GET", "/api/admin/featured-contents?docx_convert_status=failed", nil)
	if ok.Code != http.StatusOK {
		t.Fatalf("失败态过滤应 200，got %d: %s", ok.Code, ok.Body.String())
	}
	var env struct {
		Data FeaturedContentAdminPageResult `json:"data"`
	}
	if err := json.Unmarshal(ok.Body.Bytes(), &env); err != nil {
		t.Fatalf("解析响应失败: %v", err)
	}
	if env.Data.Total != 1 || len(env.Data.Items) != 1 || env.Data.Items[0].ContentID != failedID {
		t.Fatalf("failed 过滤结果 = %+v，期望只含 content_id=%d", env.Data.Items, failedID)
	}
	if env.Data.Items[0].DocxConvertStatus != DocxConvertFailed {
		t.Errorf("行状态 = %q，期望 failed（筛选结果自证）", env.Data.Items[0].DocxConvertStatus)
	}
}

// TestReconvertEndpointHTTP 重转端点的 HTTP 面：单篇就是一个 id 的批量，回执逐条给。
func TestReconvertEndpointHTTP(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	svc := NewService(db, newFeaturedFileStore(t), zap.NewNop(), withStubDocxConversion())
	id, _ := seedDocxArticle(t, svc, "方案", "方案.docx")
	r, token := newAdminFeaturedEnv(t, db)

	rec := testutil.DoWithToken(t, r, token, "POST", "/api/admin/featured-content/reconvert",
		map[string]any{"content_ids": []int{id}})
	if rec.Code != http.StatusOK {
		t.Fatalf("重转应 200，got %d: %s", rec.Code, rec.Body.String())
	}
	var env struct {
		Data FeaturedReconvertResult `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("解析响应失败: %v", err)
	}
	if len(env.Data.Results) != 1 || env.Data.Results[0].ContentID != id {
		t.Fatalf("回执 = %+v，期望一条 content_id=%d", env.Data.Results, id)
	}
	if env.Data.Results[0].DocxConvertError != "" {
		t.Errorf("单篇重转不该带失败原因: %+v", env.Data.Results[0])
	}

	// 空列表：400（不静默回 200 空结果）
	empty := testutil.DoWithToken(t, r, token, "POST", "/api/admin/featured-content/reconvert",
		map[string]any{"content_ids": []int{}})
	if empty.Code != http.StatusBadRequest {
		t.Fatalf("空 content_ids 应 400，got %d: %s", empty.Code, empty.Body.String())
	}
}
