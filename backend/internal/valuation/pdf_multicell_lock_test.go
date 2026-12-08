// 估值域 MultiCell 的地雷锁（软著复核发现的真实缺陷：gofpdf MultiCell 中文折行吞字）。
//
// 免责声明、风险提示、处置建议都因此丢过字（型 / 何 / 用 / 等）。修复方式统一为
// internal/pdfutil.MultiCellCJK —— 折行不丢字。本锁禁止生产源码再引入裸 MultiCell。
package valuation

import (
	"os"
	"strings"
	"testing"
)

// TestNoRawMultiCellLock 断言估值域生产源码不再直接使用 gofpdf 的 MultiCell。
func TestNoRawMultiCellLock(t *testing.T) {
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatalf("读取包目录失败: %v", err)
	}
	for _, e := range entries {
		// 只扫非测试源码：测试里的字面量不算（与字体嵌入锁同一口径）
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".go") || strings.HasSuffix(e.Name(), "_test.go") {
			continue
		}
		b, err := os.ReadFile(e.Name())
		if err != nil {
			t.Fatalf("读取 %s 失败: %v", e.Name(), err)
		}
		for i, line := range strings.Split(string(b), "\n") {
			trimmed := strings.TrimSpace(line)
			// 只认调用形态：注释/说明文字里提到 MultiCell 不该让这条锁变假红
			if strings.HasPrefix(trimmed, "//") {
				continue
			}
			if strings.Contains(trimmed, ".MultiCell(") {
				t.Errorf("%s:%d 不得直接调用 gofpdf MultiCell（中文折行会吞字），请改用 pdfutil.MultiCellCJK", e.Name(), i+1)
			}
		}
	}
}
