// Package course 测试共享辅助：DTO shape-lock 断言（逐字搬自 internal/service/dto_shape_test_helpers_test.go，
// P2 波 3b-1 随课程 DTO 搬进本域包；域包测试不得 import internal/service 的测试文件）。
// 断言 JSON key 集合与转换前的 map 契约逐字一致——前端契约零改动是最高优先级约束，
// 任何 DTO 字段增删都会在这里暴露，需同步评估前端影响。
package course

import (
	"encoding/json"
	"testing"
)

// marshalJSON 序列化 v（shape-lock 字节断言辅助）。
func marshalJSON(t *testing.T, v any) ([]byte, error) {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("序列化失败: %v", err)
	}
	return b, nil
}
