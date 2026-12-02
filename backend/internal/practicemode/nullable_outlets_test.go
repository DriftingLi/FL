// 练习域的 nullable 行为例（域包版本；由 internal/service/nullable_outlets_practice_test.go 拆出，波 3c-2）。
//
// 这一格为什么 nullable（原判词，随键一起搬来）：
//   - ProgressResultDTO.answers_state ⇒ **没有 error 出口的读面**：GetProgress 返回的是裸 DTO
//     （不是 (*DTO, error)），「没进度」按 200 + 零值答，于是那一格留 nil map。
//     `Get()` 的零值 map 与空 map 是两件事：`map[string]any{}` 发 `{}`，nil 发 `null`，
//     而这条出口走的正是前者都没写过的高档。
package practicemode

import (
	"testing"

	"go.uber.org/zap"

	"forklift-training/internal/testutil"
)

// nullableOutlets 键 = 包名.类型名.json键（与判据 4 的账同一格式），值 = 走真实出口取到的结果。
var nullableOutlets = map[string]func(t *testing.T) any{
	"practicemode.ProgressResultDTO.answers_state": outletProgressWithoutSavedAnswers,
}

// nullableOutletTables 是域包这张 nullable 表的汇总点；runner 逐条执行它（理由同留驻侧
// internal/core/nullable_declaration_test.go：一张只有 AST 在看的表就是花名册）。
var nullableOutletTables []map[string]func(t *testing.T) any

func init() {
	nullableOutletTables = append(nullableOutletTables, nullableOutlets)
}

// TestNullableDeclaredOutletsEmitNull 每条登记过的出口都必须真的发出 null。
//
// 键名反推 json 键：表键最后一段就是要看的键；对不上（字段被改名、被 omitempty 掉、
// 或整个类型不在射程里）一律判红，不留「找不到就当通过」的分支。
func TestNullableDeclaredOutletsEmitNull(t *testing.T) {
	testutil.AssertNullableOutlets(t, nullableOutletTables)
}

// outletProgressWithoutSavedAnswers 一名学员、一场练习都没存过 ⇒ answers_state 是 nil map。
func outletProgressWithoutSavedAnswers(t *testing.T) any {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	student := testutil.SeedStudent(t, db, "无进度学员", "x")
	svc := NewService(db, nil, zap.NewNop())
	return svc.GetProgress(student.ID, "sequential", nil)
}
