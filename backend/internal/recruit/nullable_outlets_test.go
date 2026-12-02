// 招聘域的 nullable 行为例（ADR-0065 决策 5 判据 4；P2 波 4e 随域包拆出）。
//
// 两格落在同一个事实上：`resume.JSONArray.MarshalJSON` 在 `j == nil` 时字面发出 `null`，
// 而**非** nil 的 JSONArray 只是把列里那串字节原样透传——列里存着 4 字节的 JSON 字面量 `null`
// 时，透传出来的就是 `null`。
//
// 这两格与明文卡四格的分界不在「是不是 JSONArray」，而在投影有没有重建：脱敏卡的
// resume_certifications 走 maskCertificationsJSON（解码后 make(0,n) 重编）⇒ 恒非 null，
// 已在 nonnil 表举证；expected_regions / resume_experiences 只有一道 `len(x)==0 → "[]"` 守卫
// ⇒ 4 字节脏值从守卫缝里漏过去 ⇒ 本文件两键。
//
// 键前缀是 resume.（类型住简历域），表住本包（出口是本包的读面）—— 见 nonnil 表同款判词。
package recruit

import (
	"testing"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"forklift-training/internal/model"

	"forklift-training/internal/testutil"
)

// nullableOutletsRecruit 键 = 包名.类型名.json键，值 = 走真实出口取到的结果。
var nullableOutletsRecruit = map[string]func(t *testing.T) any{
	"resume.RecruitResumeCard.expected_regions":   outletRecruitCardJSONNullColumn,
	"resume.RecruitResumeCard.resume_experiences": outletRecruitCardJSONNullColumn,
}

// nullableOutletTables 是域包这张 nullable 表的汇总点；runner 逐条执行它（不是给 AST 查名字的花名册）。
var nullableOutletTables []map[string]func(t *testing.T) any

func init() {
	nullableOutletTables = append(nullableOutletTables, nullableOutletsRecruit)
}

// TestNullableDeclaredOutletsEmitNull 每条登记过的出口都必须真的发出 null。
// 键名反推 json 键：表键最后一段就是要看的键；对不上（字段改名 / 被 omitempty / 类型不在射程）一律判红。
func TestNullableDeclaredOutletsEmitNull(t *testing.T) {
	testutil.AssertNullableOutlets(t, nullableOutletTables)
}

// seedJobCardWithJSONNullColumns 播一张简历卡，再把四个 JSONB 列写成 4 字节的 JSON 字面量
// `null`（`'null'::jsonb` 在 Postgres 与 sqlite 上都是合法值，NOT NULL 不拦它）。
// 刻意走**裸 SQL**：应用内任何写路径都会被 applyInput 归一成 `[]`，用 DTO 入口种脏列
// 就量不到列的真实形状了。逐字副本（registry 与 internal/core 各一份，域包测试不互相 import）。
func seedJobCardWithJSONNullColumns(t *testing.T, db *gorm.DB, visibility string) int {
	t.Helper()
	owner := testutil.SeedStudent(t, db, "脏列卡主", "hash")
	seedBlankJobCard(t, db, owner.ID, visibility)
	res := db.Exec("UPDATE job_cards SET expected_regions = 'null', photos = 'null', "+
		"resume_experiences = 'null', resume_certifications = 'null' WHERE user_id = ?", owner.ID)
	if res.Error != nil {
		t.Fatalf("写脏列失败: %v", res.Error)
	}
	if res.RowsAffected != 1 {
		t.Fatalf("脏列没写进去（影响 %d 行）—— 这一档列内容量不到，证据不成立", res.RowsAffected)
	}
	var card model.JobCard
	if err := db.First(&card, "user_id = ?", owner.ID).Error; err != nil {
		t.Fatalf("回读简历卡失败: %v", err)
	}
	if string(card.Photos) != "null" {
		t.Fatalf("photos 列 = %q, 期望 4 字节 JSON 字面量 null", string(card.Photos))
	}
	return owner.ID
}

// outletRecruitCardJSONNullColumn 脱敏卡出口：企业浏览读到的那张 L2 卡（脏列）。
func outletRecruitCardJSONNullColumn(t *testing.T) any {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	ownerID := seedJobCardWithJSONNullColumns(t, db, "open")
	card, err := NewService(db, zap.NewNop()).Get(ownerID)
	if err != nil {
		t.Fatalf("取脱敏简历卡失败: %v", err)
	}
	return card
}
