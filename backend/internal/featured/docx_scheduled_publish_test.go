// 定时发布到点后补转 docx 正文块（#3063）的行为例。
//
// PublishDueScheduled 是守护里的批量 UPDATE，不经过 Service.Publish；#3063 之前它只翻状态、
// 不补 ensureDocxConversion，于是排期到点的 Word 文章永久停在「无转换行」，
// 读者端按 featuredBody 的三档分档落到纯下载卡。
//
// 断言口径与 schedule_test.go 一致：只看外部行为 —— 一次守护 tick 之后库里是什么形状、
// 转换器被调了几次。不断言 SQL 文本（拆成 SELECT + UPDATE、或换 Postgres 的 RETURNING
// 都能让这组用例一字不改）。
package featured

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"gorm.io/gorm"

	"forklift-training/internal/clock"
	"forklift-training/internal/model"
)

// seedScheduledRow 种一行「定时中」的内容（status=0 + scheduled_at 已过点）。
// 排期按 UTC 落库：与写入侧 parseFeaturedPostTime 同一口径，也让 sqlite 的字符串比较
// 与 Postgres 的时间比较同义。
func seedScheduledRow(t *testing.T, db *gorm.DB, title, contentType, docxURL string) int {
	t.Helper()
	id := seedBackfillRow(t, db, title, contentType, docxURL, 0)
	when := clock.Now().Add(-time.Minute).UTC()
	if err := db.Model(&model.FeaturedContent{}).Where("content_id = ?", id).
		Update("scheduled_at", when).Error; err != nil {
		t.Fatalf("写排期失败: %v", err)
	}
	return id
}

// TestPublishDueScheduledConvertsDocx AC1：到点发布的 Word 文章必须自动有转换行。
//
// 这是 #3062 的直接成因：排期文章到点后库里查不到 featured_docx_conversion 行，
// 读者端只能退成下载卡。判据取「转换器被调过 + 库里有 ready 行」，
// 而不是「PublishDueScheduled 里有一行 ensure 调用」—— 后者换个实现就假红。
func TestPublishDueScheduledConvertsDocx(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	dueURL := fakeDocxURL("定时补转.docx")
	scheduled := seedScheduledRow(t, db, "定时发布", FeaturedContentTypeDocx, dueURL)

	if _, err := svc.PublishDueScheduled(context.Background(), clock.Now().Add(time.Hour)); err != nil {
		t.Fatalf("定时发布失败: %v", err)
	}

	row := loadFeatured(t, db, scheduled)
	if row.Status != 1 {
		t.Fatalf("到点后 status = %d，期望 1", row.Status)
	}
	if stub.total() != 1 {
		t.Fatalf("转换器调用 %d 次，期望 1 次（定时发布要补转）", stub.total())
	}
	conv := conversionRow(t, db, dueURL)
	if conv.Status != DocxConvertReady {
		t.Fatalf("转换行 status = %q，期望 ready", conv.Status)
	}

	// 补转命令不该再接手同一篇：补转只处理「已发布但没转换行」的历史残行。
	report := runBackfill(t, svc)
	if report.Converted() != 0 || stub.total() != 1 {
		t.Errorf("补转命令又动了一次：converted=%d calls=%d", report.Converted(), stub.total())
	}
}

// TestPublishDueScheduledKeepsExistingConversion AC2：已有转换行的一律不重转。
//
// 「只改标题不重转」是 ADR-0114 决定 2 的实现面（ensureDocxConversion 对已有行 no-op）；
// 排期路径若重转，会让作者改个标题就白烧一次 LibreOffice，还会把读者端推进转换中窗口。
func TestPublishDueScheduledKeepsExistingConversion(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	readyURL := fakeDocxURL("早已就绪.docx")
	scheduled := seedScheduledRow(t, db, "定时发布", FeaturedContentTypeDocx, readyURL)
	blocks := json.RawMessage(`[{"type":"paragraph","runs":[{"text":"上一版正文"}]}]`)
	if err := svc.markDocxConversion(readyURL, DocxConvertReady, "", blocks, nil); err != nil {
		t.Fatalf("写 ready 失败: %v", err)
	}
	before := conversionRow(t, db, readyURL)

	if _, err := svc.PublishDueScheduled(context.Background(), clock.Now().Add(time.Hour)); err != nil {
		t.Fatalf("定时发布失败: %v", err)
	}
	if row := loadFeatured(t, db, scheduled); row.Status != 1 {
		t.Fatalf("到点后 status = %d，期望 1", row.Status)
	}
	if stub.total() != 0 {
		t.Fatalf("已有转换行仍被重转了 %d 次", stub.total())
	}
	after := conversionRow(t, db, readyURL)
	if !after.CreatedAt.Equal(before.CreatedAt) {
		t.Errorf("created_at 变了：%v → %v", before.CreatedAt, after.CreatedAt)
	}
	if string(after.Blocks) != string(before.Blocks) {
		t.Errorf("blocks 变了：%s → %s", before.Blocks, after.Blocks)
	}
}

// TestPublishDueScheduledConversionIsIdempotent AC3：守护重跑 / 多实例不重复转换。
//
// 发布侧的幂等由 status = 0 的条件兜住（0 行 ⇒ 不进入补转分包），转换侧的幂等
// 由 ensureDocxConversion「有行即 no-op」兜住。两条各测一次。
func TestPublishDueScheduledConversionIsIdempotent(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	dueURL := fakeDocxURL("只转一次.docx")
	seedScheduledRow(t, db, "定时发布", FeaturedContentTypeDocx, dueURL)
	now := clock.Now().Add(time.Hour)

	if n, err := svc.PublishDueScheduled(context.Background(), now); err != nil || n != 1 {
		t.Fatalf("第一轮 n=%d err=%v，期望 1", n, err)
	}
	if n, err := svc.PublishDueScheduled(context.Background(), now); err != nil || n != 0 {
		t.Fatalf("第二轮 n=%d err=%v，期望 0（已无到期行）", n, err)
	}
	if stub.total() != 1 {
		t.Errorf("两轮共转换 %d 次，期望 1 次", stub.total())
	}
}

// TestPublishDueScheduledSkipsNonDocx AC4：markdown 文章与 docx_url 为空的残行不受影响。
//
// 空地址那类行是写侧不变量被破坏的残行（转换器拿不到原文），让它进补转只会多一条
// 必然失败的转换行，读者端反而从「附件不可用」变成「转换失败」。
func TestPublishDueScheduledSkipsNonDocx(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	markdown := seedScheduledRow(t, db, "定时 Markdown", FeaturedContentTypeMarkdown, "")
	emptyURL := seedScheduledRow(t, db, "定时无地址", FeaturedContentTypeDocx, "")

	n, err := svc.PublishDueScheduled(context.Background(), clock.Now().Add(time.Hour))
	if err != nil {
		t.Fatalf("定时发布失败: %v", err)
	}
	if n != 2 {
		t.Fatalf("补发条数 = %d，期望 2（非 docx 也该准时发布）", n)
	}
	for _, id := range []int{markdown, emptyURL} {
		if row := loadFeatured(t, db, id); row.Status != 1 {
			t.Errorf("content_id=%d 未准时发布，status=%d", id, row.Status)
		}
	}
	if stub.total() != 0 {
		t.Errorf("转换器被调用 %d 次，期望 0", stub.total())
	}
	if got := countDocxStatus(t, db, DocxConvertReady) + countDocxStatus(t, db, DocxConvertPending) +
		countDocxStatus(t, db, DocxConvertFailed); got != 0 {
		t.Errorf("多出 %d 条转换行，期望 0", got)
	}
}

// TestPublishDueScheduledRecordsConversionFailure 转换失败也必须留痕。
//
// 失败与「没有记录」在读者端是两张不同的卡：失败给「说明 + 原因」，
// 没有记录给纯下载卡（#3062 的现象）。所以失败的路径也要把状态行写出来。
func TestPublishDueScheduledRecordsConversionFailure(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)

	brokenURL := fakeDocxURL("转不出来.docx")
	scheduled := seedScheduledRow(t, db, "定时发布", FeaturedContentTypeDocx, brokenURL)
	stub.failOn[brokenURL] = errors.New("这份文档无法转换")

	if _, err := svc.PublishDueScheduled(context.Background(), clock.Now().Add(time.Hour)); err != nil {
		t.Fatalf("转换失败不该让发布失败: %v", err)
	}
	if row := loadFeatured(t, db, scheduled); row.Status != 1 {
		t.Fatalf("到点后 status = %d，期望 1（发布与转换成败无关）", row.Status)
	}
	conv := conversionRow(t, db, brokenURL)
	if conv.Status != DocxConvertFailed {
		t.Fatalf("转换行 status = %q，期望 failed", conv.Status)
	}
	if conv.Error == "" {
		t.Error("失败行缺原因（作者端要拿它显示说明卡）")
	}
}
