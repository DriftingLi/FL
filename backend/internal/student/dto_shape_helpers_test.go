// student 包测试共享辅助：DTO shape-lock 断言（原 internal/service/dto_shape_test_helpers_test.go 的
// 域内副本，波 4b 随 dto_shape_test.go 搬进本包；断言 JSON key 集合与转换前的 map 契约逐字一致）。
package student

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
