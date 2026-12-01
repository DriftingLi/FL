package storage

import (
	"testing"

	"forklift-training/internal/config"
)

// TestNewStorageFromConfigPicksDriver 装配根的存储选择只有这一处：driver=r2 走对象存储，其余走本地磁盘。
//
// 断言的是**选了哪一档**而不是 r2 实例的内部状态：本用例不该连 Cloudflare（也不该需要凭证）。
// 而「两个 main 都调同一个构造器」由 backfill-docx-blocks 与 cmd/server 两侧的编译面保证。
func TestNewStorageFromConfigPicksDriver(t *testing.T) {
	local, err := NewStorageFromConfig(&config.Config{UploadFolder: "static/uploads"})
	if err != nil {
		t.Fatalf("local 驱动装配失败: %v", err)
	}
	if _, ok := local.(*LocalStorage); !ok {
		t.Fatalf("缺省驱动装配出 %T，期望 *LocalStorage", local)
	}

	// driver 只认字面量 "r2"：空串与其它值都落到本地磁盘（与 STORAGE_DRIVER 的默认值 local 同义）。
	for _, driver := range []string{"", "local", "LOCAL", "s3"} {
		st, err := NewStorageFromConfig(&config.Config{Storage: config.StorageConfig{Driver: driver}})
		if err != nil {
			t.Fatalf("driver=%q 装配失败: %v", driver, err)
		}
		if _, ok := st.(*LocalStorage); !ok {
			t.Errorf("driver=%q 装配出 %T，期望 *LocalStorage", driver, st)
		}
	}

	// r2 这一档只验「认得出、并且真的去建对象存储实例」：缺 endpoint 与 accountID 时
	// NewR2Storage 会退化成 https://.r2.cloudflarestorage.com，但它仍返回 *R2Storage。
	// 不在这里造真凭证，那一面由 r2.go 自己的用例与部署验收覆盖。
	st, err := NewStorageFromConfig(&config.Config{
		UploadFolder: t.TempDir(),
		Storage:      config.StorageConfig{Driver: "r2", R2PublicDomain: "https://cdn.example.com"},
	})
	if err != nil {
		t.Fatalf("r2 驱动装配失败（构造器不该在创建阶段连网）: %v", err)
	}
	if _, ok := st.(*R2Storage); !ok {
		t.Fatalf("driver=r2 装配出 %T，期望 *R2Storage", st)
	}
}
