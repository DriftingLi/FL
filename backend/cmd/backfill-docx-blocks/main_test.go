// 补转命令（#2981）的三条锁：
//
//  1. 默认干跑、-write 才落库——与 backfill-asset-domain 同一口径，运维敲下去第一下
//     不该改任何东西；
//  2. 退出码讲清「能不能收工」：有失败或有残留「转换中」都算没跑干净（非零退出），
//     干跑永远 0（它没有改动任何东西，也不是失败）；
//  3. 失败清单可读：每篇带 content_id、标题、文件与原因，且不因一篇失败而截断整份报告。
//
// 转换器走替身（WithDocxConverter）：真转换要 Sidecar + LibreOffice，几十秒一份。
package main

import (
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"testing"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/featured"
	"forklift-training/internal/filestore"
	"forklift-training/internal/model"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// stubConverter 按文件判成败的转换替身；blocks 固定，media 为空（落盘由 featured 自己的用例覆盖）。
type stubConverter struct {
	failOn map[string]error
	blocks json.RawMessage
	calls  map[string]int
}

func newStubConverter() *stubConverter {
	return &stubConverter{failOn: map[string]error{}, calls: map[string]int{}}
}

func (s *stubConverter) convert(docxURL string, _ []byte) (json.RawMessage, []string, error) {
	s.calls[docxURL]++
	if err := s.failOn[docxURL]; err != nil {
		return nil, nil, err
	}
	blocks := s.blocks
	if blocks == nil {
		blocks = json.RawMessage(`[{"type":"paragraph","runs":[{"text":"补出来的正文"}]}]`)
	}
	return blocks, nil, nil
}

// newEnv 内存库 + 临时本地存储 + 转换替身的服务。
func newEnv(t *testing.T) (*featured.Service, *gorm.DB, *stubConverter) {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	fileSvc := filestore.NewFileStore("", storage.NewLocalStorage(t.TempDir()), zap.NewNop())
	stub := newStubConverter()
	svc := featured.NewService(db, fileSvc, zap.NewNop(), featured.WithDocxConverter(stub.convert))
	return svc, db, stub
}

// seedArticle 直接建一行 docx 文章（存量文章的形态服务层造不出来）。
func seedArticle(t *testing.T, db *gorm.DB, title, docxName string, status int16) int {
	t.Helper()
	row := model.FeaturedContent{
		Title: title, Category: "industry", Language: "zh",
		ContentType: featured.FeaturedContentTypeDocx, DocxURL: articleURL(docxName), Status: status,
	}
	if err := db.Create(&row).Error; err != nil {
		t.Fatalf("建内容行 %q 失败: %v", title, err)
	}
	return row.ContentID
}

func articleURL(name string) string {
	return "/static/uploads/" + filestore.FeaturedDocxDirPrefix + "/" + name
}

func countStatus(t *testing.T, db *gorm.DB, status string) int64 {
	t.Helper()
	var n int64
	if err := db.Model(&model.FeaturedDocxConversion{}).Where("status = ?", status).Count(&n).Error; err != nil {
		t.Fatalf("统计 %q 状态失败: %v", status, err)
	}
	return n
}

// TestRunDefaultsToDryRun AC1：不带 -write 只清点，不转换、不建状态行。
func TestRunDefaultsToDryRun(t *testing.T) {
	svc, db, stub := newEnv(t)
	seedArticle(t, db, "存量一篇", "a.docx", 1)

	var out strings.Builder
	code := run(svc, false, &out)
	text := out.String()

	if code != exitClean {
		t.Errorf("干跑退出码 = %d，期望 %d（干跑没有改动，不是失败）", code, exitClean)
	}
	if stub.calls[articleURL("a.docx")] != 0 {
		t.Errorf("干跑触发了转换（%d 次），期望 0", stub.calls[articleURL("a.docx")])
	}
	if !strings.Contains(text, "dry-run") {
		t.Errorf("输出没写明这是干跑：\n%s", text)
	}
	if !strings.Contains(text, featured.DocxBackfillWouldConvert) {
		t.Errorf("输出没报出「将补转」那一档：\n%s", text)
	}
	var rows int64
	if err := db.Model(&model.FeaturedDocxConversion{}).Count(&rows).Error; err != nil {
		t.Fatalf("统计状态行失败: %v", err)
	}
	if rows != 0 {
		t.Errorf("干跑建了 %d 条状态行，期望 0", rows)
	}
}

// TestRunWriteConvertsAndExitsClean AC1 + AC2：写模式全部补上、退出码 0、清单里逐篇可见。
func TestRunWriteConvertsAndExitsClean(t *testing.T) {
	svc, db, stub := newEnv(t)
	first := seedArticle(t, db, "第一篇", "a.docx", 1)
	second := seedArticle(t, db, "第二篇", "b.docx", 1)

	var out strings.Builder
	code := run(svc, true, &out)
	text := out.String()

	if code != exitClean {
		t.Fatalf("全部成功时退出码 = %d，期望 %d\n%s", code, exitClean, text)
	}
	if stub.calls[articleURL("a.docx")] != 1 || stub.calls[articleURL("b.docx")] != 1 {
		t.Errorf("各转 1 次的期望落空：%v", stub.calls)
	}
	for _, id := range []int{first, second} {
		if !strings.Contains(text, strconv.Itoa(id)) {
			t.Errorf("输出里没有 content_id=%d 那一行：\n%s", id, text)
		}
	}
	if pending, ready := countStatus(t, db, featured.DocxConvertPending), countStatus(t, db, featured.DocxConvertReady); pending != 0 || ready != 2 {
		t.Errorf("跑完 pending=%d ready=%d，期望 0 / 2", pending, ready)
	}
}

// TestRunReportsFailuresAndExitsNonZero AC5：
// 一篇失败不中断其余，失败清单带原因，退出码非零（有失败 = 没跑干净）。
//
// 断言的是**输出里有原因而且那句话没有内部信息**，不是「原文照抄」：清单会被运维按上线
// 文档抄进票与 PR，所以它该是人话（docxFailureReason 的产出），原始错误在服务日志里。
func TestRunReportsFailuresAndExitsNonZero(t *testing.T) {
	svc, db, stub := newEnv(t)
	good := seedArticle(t, db, "好的", "good.docx", 1)
	bad := seedArticle(t, db, "坏的", "bad.docx", 1)
	// 生产里真会出现的形状：sidecar 主机名解析不出来。
	stub.failOn[articleURL("bad.docx")] = &url.Error{
		Op:  "Post",
		URL: "http://libreoffice:8000/convert-docx",
		Err: &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("lookup libreoffice: no such host")},
	}

	var out strings.Builder
	code := run(svc, true, &out)
	text := out.String()

	if code != exitFailures {
		t.Errorf("有失败时退出码 = %d，期望 %d", code, exitFailures)
	}
	if !strings.Contains(text, "失败") || !strings.Contains(text, "原因:") {
		t.Errorf("输出没带失败原因：\n%s", text)
	}
	for _, banned := range []string{"lookup", "libreoffice:8000", "dial", "://"} {
		if strings.Contains(text, banned) {
			t.Errorf("失败清单带出了内部信息 %q（运维会把它抄进票里）：\n%s", banned, text)
		}
	}
	if !strings.Contains(text, strconv.Itoa(bad)) {
		t.Errorf("失败清单里没有 content_id=%d：\n%s", bad, text)
	}
	if !strings.Contains(text, strconv.Itoa(good)) {
		t.Errorf("输出里没有成功那篇 content_id=%d（单篇失败不该吞掉其余）：\n%s", good, text)
	}
	// 好的那篇确实补上了：失败隔离的硬证据在库里，不在输出里。
	var ready int64
	if err := db.Model(&model.FeaturedDocxConversion{}).
		Where("docx_url = ? AND status = ?", articleURL("good.docx"), featured.DocxConvertReady).
		Count(&ready).Error; err != nil {
		t.Fatalf("统计 ready 失败: %v", err)
	}
	if ready != 1 {
		t.Errorf("好的那篇没有落成 ready（ready=%d）", ready)
	}
}

// TestRunSecondPassIsNoop AC3：第二遍全是 skipped，不再转换，退出码仍 0。
func TestRunSecondPassIsNoop(t *testing.T) {
	svc, db, stub := newEnv(t)
	seedArticle(t, db, "存量", "a.docx", 1)

	var first strings.Builder
	if code := run(svc, true, &first); code != exitClean {
		t.Fatalf("首跑退出码 = %d，期望 %d\n%s", code, exitClean, first.String())
	}
	callsAfterFirst := stub.calls[articleURL("a.docx")]

	var second strings.Builder
	code := run(svc, true, &second)
	text := second.String()

	if code != exitClean {
		t.Errorf("第二遍退出码 = %d，期望 %d（全部已就绪 = 跑干净）\n%s", code, exitClean, text)
	}
	if stub.calls[articleURL("a.docx")] != callsAfterFirst {
		t.Errorf("第二遍又转换了（%d → %d）", callsAfterFirst, stub.calls[articleURL("a.docx")])
	}
	if !strings.Contains(text, featured.DocxBackfillSkipped) {
		t.Errorf("第二遍输出没体现出「全部已就绪」：\n%s", text)
	}
}

// TestRunResumesAfterInterruption AC4：先坏后好，重跑只补没成的那篇。
func TestRunResumesAfterInterruption(t *testing.T) {
	svc, db, stub := newEnv(t)
	seedArticle(t, db, "早就好", "done.docx", 1)
	seedArticle(t, db, "没补完", "rest.docx", 1)

	stub.failOn[articleURL("rest.docx")] = errors.New("sidecar 超时")
	var first strings.Builder
	if code := run(svc, true, &first); code != exitFailures {
		t.Fatalf("首跑（有一篇失败）退出码 = %d，期望 %d", code, exitFailures)
	}

	delete(stub.failOn, articleURL("rest.docx"))
	stub.calls[articleURL("done.docx")] = 0
	var second strings.Builder
	code := run(svc, true, &second)

	if code != exitClean {
		t.Fatalf("重跑退出码 = %d，期望 %d（补完了就干净）\n%s", code, exitClean, second.String())
	}
	if stub.calls[articleURL("done.docx")] != 0 {
		t.Errorf("重跑重转了已就绪的那篇（%d 次）", stub.calls[articleURL("done.docx")])
	}
	if stub.calls[articleURL("rest.docx")] < 1 {
		t.Error("重跑没有补上次没成的那篇")
	}
}

// TestExitCodeOfThreeWays 退出码三档各司其职：干净 0、有失败 1、只剩残留转换中 2。
// 残留那一档造不出来（本命令同步跑完，pending 只可能来自另一个进程），
// 故直接喂报告——退出码本身是纯函数，不必为它去演一次并发。
func TestExitCodeOfThreeWays(t *testing.T) {
	cases := []struct {
		name   string
		report *featured.DocxBackfillReport
		want   int
	}{
		{"全就绪", &featured.DocxBackfillReport{Items: []featured.DocxBackfillItem{
			{Outcome: featured.DocxBackfillConverted}, {Outcome: featured.DocxBackfillSkipped},
		}}, exitClean},
		{"有失败", &featured.DocxBackfillReport{Items: []featured.DocxBackfillItem{
			{Outcome: featured.DocxBackfillConverted}, {Outcome: featured.DocxBackfillFailed, Reason: "损坏"},
		}}, exitFailures},
		{"只剩残留转换中", &featured.DocxBackfillReport{
			Items: []featured.DocxBackfillItem{{Outcome: featured.DocxBackfillConverted}}, Pending: 1,
		}, exitPending},
	}
	for _, c := range cases {
		if got := exitCodeOf(c.report); got != c.want {
			t.Errorf("%s：退出码 = %d，期望 %d", c.name, got, c.want)
		}
	}
}

// TestRunFailureThenPendingIsFailure 有失败时优先报失败：失败要人查原因，
// 被「还有转换中」盖住会让那次失败从退出码里消失。
func TestRunFailureThenPendingIsFailure(t *testing.T) {
	report := &featured.DocxBackfillReport{
		Items:   []featured.DocxBackfillItem{{Outcome: featured.DocxBackfillFailed}},
		Pending: 3,
	}
	if got := exitCodeOf(report); got != exitFailures {
		t.Errorf("退出码 = %d，期望 %d", got, exitFailures)
	}
}

// TestValidateRequiresDSN 没有连接串就没有候选（干跑也连库），且要提示到具体变量名。
func TestValidateRequiresDSN(t *testing.T) {
	err := validateDSN("")
	if err == nil {
		t.Fatal("空 DSN 应报错")
	}
	if !strings.Contains(err.Error(), "DATABASE_URL") {
		t.Errorf("错误信息没提示 DATABASE_URL：%v", err)
	}
	if err := validateDSN("postgres://x"); err != nil {
		t.Errorf("给了 DSN 不该报错: %v", err)
	}
}

// TestLoadConfigAcceptsDSNWithoutEnv 生产环境下 DATABASE_URL 是必填项，而文档承诺 -dsn 能顶替它。
//
// 这条用例钉的正是那个次序：先 Load 再赋值，开发环境（不校验）跑得通、生产环境（校验）
// 却会在 -dsn 生效之前就报「缺少 DATABASE_URL」——断言必须造出那个环境才验得到。
func TestLoadConfigAcceptsDSNWithoutEnv(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("DATABASE_URL", "")
	// 生产环境的其余必填项：本用例只关心连接串那一条，把别的都填成合法值，
	// 让失败原因（如果失败）必然指向 DATABASE_URL。
	t.Setenv("SECRET_KEY", "real-secret")
	t.Setenv("JWT_SECRET_KEY", "real-jwt-secret")
	t.Setenv("CORS_ORIGINS", "https://example.com")
	t.Setenv("AUTH_COOKIE_DOMAIN", "example.com")
	t.Setenv("ADMIN_DEFAULT_PASSWORD", "not-the-default-1")
	t.Setenv("TUTOR_DEFAULT_PASSWORD", "not-the-default-2")
	t.Setenv("STUDENT_DEFAULT_PASSWORD", "not-the-default-3")

	const dsn = "postgres://forklift:secret@db.internal:5432/forklift_training?sslmode=disable"
	cfg, err := loadConfig(dsn)
	if err != nil {
		t.Fatalf("带 -dsn 而环境变量为空时不该报错: %v", err)
	}
	if cfg.DatabaseURL != dsn {
		t.Errorf("cfg.DatabaseURL = %q，期望 -dsn 的值 %q", cfg.DatabaseURL, dsn)
	}

	// 反向：不给 -dsn 就仍然要在生产环境报缺 DATABASE_URL（-dsn 是补充通道，不是放宽校验）。
	if _, err := loadConfig(""); err == nil {
		t.Error("生产环境既没 DATABASE_URL 也没 -dsn 时应报错")
	}
}

// TestLoadConfigRestoresEnv -dsn 借环境变量通道覆盖，用完必须还原：
// 同一个进程里再 Load 一次（或并发跑别的用例）不该看见那把临时值。
func TestLoadConfigRestoresEnv(t *testing.T) {
	t.Setenv("APP_ENV", "development")
	t.Setenv("DATABASE_URL", "postgres://original/db")

	if _, err := loadConfig("postgres://override/db"); err != nil {
		t.Fatalf("loadConfig 失败: %v", err)
	}
	if got := os.Getenv(dsnEnvKey); got != "postgres://original/db" {
		t.Errorf("覆盖后环境变量 = %q，期望还原成原值", got)
	}

	// 原本没有这个变量时，用完也不该留下一个。
	t.Setenv(dsnEnvKey, "")
	os.Unsetenv(dsnEnvKey)
	if _, err := loadConfig("postgres://override/db"); err != nil {
		t.Fatalf("loadConfig 失败: %v", err)
	}
	if _, ok := os.LookupEnv(dsnEnvKey); ok {
		t.Errorf("原本没有 %s 时，覆盖后不该留下它（值 %q）", dsnEnvKey, os.Getenv(dsnEnvKey))
	}
}
