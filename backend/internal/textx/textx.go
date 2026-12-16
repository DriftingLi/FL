// Package textx 文本处理的叶子包（P2 波 4b，ADR-0070）：跨域共享的无状态纯函数。
// 收藏域与搜索域都要截断摘要，放任一域包都会让另一个域 import 兄弟域 ⇒ 按 ADR-0070 的第三种破法进叶子包。
package textx

import (
	"strings"
	"unicode/utf8"
)

// Snippet 截取前 n 个 rune 作为摘要（超出加省略号）。
func Snippet(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	runes := []rune(s)
	return string(runes[:n]) + "…"
}

// EscapeLike 转义 LIKE 的元字符：用户串必须按**字面**匹配——
// 否则「100%」会退化成「以 100 开头」、「%」直接命中全表（#980）。
//
// 单份实现（#3289）：search / course / portalproduct 三处原有同形副本，论坛与商城/简历/岗位
// 也要同一口径；留三份就意味着「加一个域的搜索」= 抄第四遍。查询侧必须配 ESCAPE 子句。
func EscapeLike(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

// LikePattern 构造 LIKE 模式串（两侧转小写 + 首尾通配）：与 EscapeLike 成对使用，
// 查询侧一律写成 LOWER(col) LIKE ? ESCAPE '\\'——SQLite 没有 ILIKE（实测直接 500），
// 两侧 LOWER + 显式 ESCAPE 是 Postgres/SQLite 双兼容写法（先例见 ADR-0049）。
func LikePattern(keyword string) string {
	return "%" + EscapeLike(strings.ToLower(keyword)) + "%"
}
