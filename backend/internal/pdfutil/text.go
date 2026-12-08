// Package pdfutil 共享 PDF 能力：内嵌中文字体加载、通用排版常量与本包的中文折行。
package pdfutil

import (
	"strings"

	"github.com/jung-kurt/gofpdf"
)

// WrapByWidth 按版面宽度把一段文本折成若干行。
//
// 存在的理由：gofpdf v1.16.2 的 MultiCell 在中文折行处会吞掉断点那个字
// （内部渲染到断点前一字符后把游标推到断点之后，断点字符既没画出来也不再参与下一行）。
// 残值域评估报告的免责声明与风险提示都因此丢过字（型 / 何 / 用 / 等）。
// 本函数逐字贪心装载，断点处的字符留在行尾，因此折行不丢字。
//
// 规则：
//   - 只按宽度折行，不按词折；行内若出现过半角空格，优先在最后一个空格处断行，该空格被吞掉（它变成了换行）；
//   - 单个字符本身超过 limit 时独占一行（保证一定前进，不会死循环）；
//   - 换行符强制断段（CR LF 视同 LF）；空段落产生一个空行，与 gofpdf MultiCell 语义一致；
//   - measure 为 nil 时按不折行处理；limit 小于等于 0 时同样不折。
//
// measure 由调用方注入（生产传 pdf.GetStringWidth），便于测试用确定性的量法。
func WrapByWidth(text string, limit float64, measure func(string) float64) []string {
	if measure == nil || limit <= 0 {
		return []string{text}
	}
	normalized := strings.ReplaceAll(text, "\r\n", "\n")
	paras := strings.Split(normalized, "\n")
	out := make([]string, 0, len(paras))
	for _, p := range paras {
		out = append(out, wrapParagraph(p, limit, measure)...)
	}
	return out
}

// wrapParagraph 折一个不含换行符的段落。
func wrapParagraph(para string, limit float64, measure func(string) float64) []string {
	if para == "" {
		return []string{""}
	}
	runes := []rune(para)
	lines := make([]string, 0, 4)
	start := 0
	for start < len(runes) {
		// 从 start 起尽量多装字符，end 停在第一个装不下的位置
		end := start
		lastSpace := -1
		for end < len(runes) {
			if end > start && measure(string(runes[start:end+1])) > limit {
				break
			}
			if runes[end] == ' ' {
				lastSpace = end
			}
			end++
		}
		if end >= len(runes) {
			lines = append(lines, string(runes[start:]))
			break
		}
		if lastSpace > start {
			lines = append(lines, string(runes[start:lastSpace]))
			start = lastSpace + 1 // 折行处的半角空格吞掉
			continue
		}
		lines = append(lines, string(runes[start:end]))
		start = end
	}
	if len(lines) == 0 {
		lines = append(lines, "")
	}
	return lines
}

// MultiCellCJK 是 gofpdf MultiCell 的替代：折行语义相同（同样的行高、同样的对齐、
// 同样的整块高度），但中文折行不丢字。高度估算请直接用 len(WrapByWidth(...)) 得行数。
func MultiCellCJK(pdf *gofpdf.Fpdf, w, h float64, txt, align string, fill bool) {
	if pdf == nil {
		return
	}
	for _, line := range WrapByWidth(txt, w, pdf.GetStringWidth) {
		pdf.CellFormat(w, h, line, "", 2, align, fill, 0, "")
	}
}
