package pdfutil

import (
	"strings"
	"testing"
)

// runeWidth 确定性量法：每个字符记 1.0。宽度上限即「每行最多几个字」。
func runeWidth(s string) float64 { return float64(len([]rune(s))) }

func TestWrapByWidthNoCharLost(t *testing.T) {
	cases := []struct {
		name  string
		text  string
		limit float64
	}{
		{"纯中文", "本评估报告由叉车残值评估系统自动生成，报告中所有数据及结论均基于系统算法模型综合计算得出。", 10},
		{"含半角空格", "本报告有效期为自生成之日起 6 个月，逾期需重新评估。", 8},
		{"超长无空格", "abcdefghijklmnopqrstuvwxyz0123456789", 7},
		{"单字超宽", "中", 0.5},
		{"含换行", "第一段文字\n第二段文字较长需要折行处理", 5},
		{"CRLF", "甲\r\n乙", 10},
		{"空串", "", 10},
		{"空段落", "甲\n\n乙", 10},
		{"正好整行", "恰好五个字啊", 5},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			lines := WrapByWidth(c.text, c.limit, runeWidth)
			if len(lines) == 0 {
				t.Fatalf("不得返回空行集")
			}
			for i, ln := range lines {
				if w := runeWidth(ln); w > c.limit && len([]rune(ln)) > 1 {
					t.Errorf("第 %d 行宽 %.0f 超过上限 %.0f: %q", i, w, c.limit, ln)
				}
			}
			// 无丢字：去掉被吞掉的半角空格与换行符后，拼接结果必须与原文一致
			got := strings.ReplaceAll(strings.Join(lines, ""), " ", "")
			want := strings.ReplaceAll(strings.ReplaceAll(c.text, "\r\n", ""), "\n", "")
			want = strings.ReplaceAll(want, " ", "")
			if got != want {
				t.Errorf("折行丢字或改字\n got: %q\nwant: %q", got, want)
			}
		})
	}
}

func TestWrapByWidthNoInfiniteLoop(t *testing.T) {
	// 单字符宽度远超上限时必须仍然前进（每行一个字），不得死循环
	lines := WrapByWidth("一二三四五", 0.1, runeWidth)
	if len(lines) != 5 {
		t.Fatalf("逐字独占行，期望 5 行，得到 %d 行: %v", len(lines), lines)
	}
}

func TestWrapByWidthNilMeasure(t *testing.T) {
	const in = "不折行的长文本内容"
	lines := WrapByWidth(in, 1, nil)
	if len(lines) != 1 || lines[0] != in {
		t.Fatalf("measure 为 nil 时应原样单行返回，得到 %v", lines)
	}
	lines = WrapByWidth(in, 0, runeWidth)
	if len(lines) != 1 || lines[0] != in {
		t.Fatalf("limit <= 0 时应原样单行返回，得到 %v", lines)
	}
}

func TestMultiCellCJKNilPDF(t *testing.T) {
	// 防御性：nil 实例直接返回，不得 panic（调用点可能在初始化失败路径上）
	MultiCellCJK(nil, 100, 4, "任意文本", "L", false)
}
