// 上线步骤里那两条核对查询的判据锁（#2981）。
//
// 为什么把 SQL 抄进测试：上线文档最容易烂的地方不是正文，是里面的查询——表名改了、
// 列名改了、JOIN 键改了，文档照旧「跑出来是绿的」，人却看不到自己该看的东西。
// 这里跑的是 docs/design/2981-…上线步骤.md §3.1 / §3.2 的**同一段 SQL**，
// 只把 psql 那层外壳去掉。判据是「能跑通 + 这两种库状态在结果里认得出」。
//
// 口径：测试库是 SQLite（auto-migrate），这两条查询只用 LEFT JOIN / coalesce / <> / ORDER BY，
// 三种引擎同义。Postgres 上独有的部分（information_schema、psql 外壳）不在这里。
package featured

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gorm.io/gorm"
)

// 与上线文档 §3.1 逐字一致。
const queryDocxStatusTally = `SELECT status, count(*) AS n
   FROM featured_docx_conversion
  GROUP BY status
  ORDER BY status`

// 与上线文档 §3.2 逐字一致。
const queryPublishedDocxState = `SELECT c.content_id, c.title,
          coalesce(x.status, '(无记录)') AS convert_status
     FROM featured_content c
     LEFT JOIN featured_docx_conversion x ON x.docx_url = c.docx_url
    WHERE c.content_type = 'docx' AND c.status = 1 AND c.docx_url <> ''
    ORDER BY convert_status, c.content_id`

// TestRolloutVerificationQueries 文档里的两条查询要能把「跑干净」与「没跑干净」分开。
func TestRolloutVerificationQueries(t *testing.T) {
	svc, db, _ := newDocxBackfillSvc(t)

	// 三种现场各一篇：还没记录（存量）、转换中（被别的进程重排）、已就绪。
	legacy := seedBackfillRow(t, db, "还没记录", FeaturedContentTypeDocx, fakeDocxURL("legacy.docx"), 1)
	pendingURL := fakeDocxURL("pending.docx")
	pending := seedBackfillRow(t, db, "转换中", FeaturedContentTypeDocx, pendingURL, 1)
	if err := svc.markDocxConversion(pendingURL, DocxConvertPending, "", nil, nil); err != nil {
		t.Fatalf("写 pending 失败: %v", err)
	}
	ready := seedBackfillRow(t, db, "已就绪", FeaturedContentTypeDocx, fakeDocxURL("ready.docx"), 1)
	if err := svc.markDocxConversion(fakeDocxURL("ready.docx"), DocxConvertReady, "", json.RawMessage("[]"), nil); err != nil {
		t.Fatalf("写 ready 失败: %v", err)
	}
	// 不该被这两条查询命中的两类：草稿与 markdown。
	seedBackfillRow(t, db, "草稿", FeaturedContentTypeDocx, fakeDocxURL("draft.docx"), 0)
	seedBackfillRow(t, db, "图文", FeaturedContentTypeMarkdown, "", 1)

	// §3.2：跑之前，三种状态都要在结果里认得出（含「无记录」那一档）。
	before := readPublishedDocxState(t, db)
	wantBefore := map[int]string{legacy: "(无记录)", pending: DocxConvertPending, ready: DocxConvertReady}
	if len(before) != len(wantBefore) {
		t.Fatalf("§3.2 查出 %d 行，期望 %d 行（草稿与图文不该进）：%+v", len(before), len(wantBefore), before)
	}
	for id, want := range wantBefore {
		if got, ok := before[id]; !ok || got != want {
			t.Errorf("§3.2 content_id=%d convert_status=%q（在表里? %v），期望 %q", id, got, ok, want)
		}
	}

	// 补转之后：§3.1 里不许再有 pending 行，§3.2 里不许再有「(无记录)」。
	if _, err := svc.BackfillDocxContents(DocxBackfillOptions{Write: true}); err != nil {
		t.Fatalf("补转失败: %v", err)
	}
	for status, n := range readStatusTally(t, db) {
		if status == DocxConvertPending && n > 0 {
			t.Errorf("§3.1 跑完仍有 %d 条 pending", n)
		}
	}
	after := readPublishedDocxState(t, db)
	if len(after) != 3 {
		t.Fatalf("§3.2 补转后查出 %d 行，期望 3 行：%+v", len(after), after)
	}
	for id, status := range after {
		if status != DocxConvertReady {
			t.Errorf("§3.2 补转后 content_id=%d convert_status=%q，期望全是 ready", id, status)
		}
	}
}

// readStatusTally 跑 §3.1 并摊成 status → 条数。
func readStatusTally(t *testing.T, db *gorm.DB) map[string]int64 {
	t.Helper()
	rows, err := db.Raw(queryDocxStatusTally).Rows()
	if err != nil {
		t.Fatalf("§3.1 查询失败: %v", err)
	}
	defer func() { _ = rows.Close() }()
	out := map[string]int64{}
	for rows.Next() {
		var status string
		var n int64
		if err := rows.Scan(&status, &n); err != nil {
			t.Fatalf("§3.1 扫描失败: %v", err)
		}
		out[status] = n
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("§3.1 读行失败: %v", err)
	}
	return out
}

// readPublishedDocxState 跑 §3.2 并摊成 content_id → convert_status。
func readPublishedDocxState(t *testing.T, db *gorm.DB) map[int]string {
	t.Helper()
	rows, err := db.Raw(queryPublishedDocxState).Rows()
	if err != nil {
		t.Fatalf("§3.2 查询失败: %v", err)
	}
	defer func() { _ = rows.Close() }()
	out := map[int]string{}
	for rows.Next() {
		var id int
		var title, status string
		if err := rows.Scan(&id, &title, &status); err != nil {
			t.Fatalf("§3.2 扫描失败: %v", err)
		}
		out[id] = status
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("§3.2 读行失败: %v", err)
	}
	return out
}

// rolloutDocPath 上线步骤文档（相对本包目录）。
const rolloutDocPath = "../../../docs/design/2981-docx正文块存量补转-上线步骤.md"

// TestRolloutDocQueriesMatchTheTested 文档漂移锁：上线文档里那两段要人抄去跑的 SQL，
// 必须与上面跑过的两段逐字一致。
//
// 为什么值得锁：上线文档坏掉不会有人报错——运维照着跑，结果少了「(无记录)」这一档，
// 看起来全绿而实际上有文章根本没进名单。这不是文档洁癖，是核对判据本身。
func TestRolloutDocQueriesMatchTheTested(t *testing.T) {
	data, err := os.ReadFile(filepath.FromSlash(rolloutDocPath))
	if err != nil {
		t.Fatalf("读上线文档失败（路径或文件名改了？）: %v", err)
	}
	doc := string(data)
	// 文档里 SQL 包在 psql -c "…" 的 shell 引号里，逐行只是缩进对齐；
	// 比对前把两侧的空白折叠掉，让「排版对齐」不算漂移，「少一个条件」才算。
	compact := func(s string) string {
		return strings.Join(strings.Fields(s), " ")
	}
	flatDoc := compact(doc)
	for name, query := range map[string]string{
		"§3.1": queryDocxStatusTally,
		"§3.2": queryPublishedDocxState,
	} {
		if !strings.Contains(flatDoc, compact(query)) {
			t.Errorf("上线文档 %s 的 SQL 与 docx_backfill_rollout_test.go 跑过的那段不一致"+
				"（文档与判据已漂移，先对齐再合）", name)
		}
	}
}
