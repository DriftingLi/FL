package storage

import (
	"context"
	"time"

	"forklift-training/internal/config"
)

// NewStorageFromConfig 按配置装配存储实例：driver=r2 走对象存储，其余走本地磁盘。
//
// 为什么这个选择归 storage 包、而不是各 cmd 自己写一份：装配根（cmd/server）与一次性运维命令
// （cmd/backfill-docx-blocks 要读 docx 原文、写文档内图片）必须落在**同一份**判据上。两侧各写
// 一份时，补转会在 R2 部署里读到本地磁盘、把图片写到读者取不到的地方，而两边都编译得过、
// 本地 local 驱动下也都跑得通——只在生产露头。与 security.SessionFromConfigWithBlacklist
// 同一形态：谁拥有类型，谁提供配置面构造器。
func NewStorageFromConfig(cfg *config.Config) (Storage, error) {
	if cfg.Storage.Driver == "r2" {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return NewR2Storage(ctx,
			cfg.Storage.R2Endpoint,
			cfg.Storage.R2AccountID,
			cfg.Storage.R2AccessKeyID,
			cfg.Storage.R2SecretAccessKey,
			cfg.Storage.R2Bucket,
			cfg.Storage.R2PublicDomain,
		)
	}
	// 默认本地磁盘
	return NewLocalStorage(cfg.UploadFolder), nil
}
