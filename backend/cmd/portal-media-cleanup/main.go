// Command portal-media-cleanup 跑一轮官网产品图片回收（过期导入批次 + 孤儿媒体行/对象 + 前缀差集）。
//
// 口径与守护一致（共用 portalproduct.Service.CleanupMedia）：
//   - 默认 dry-run，只清点；-write 才删；
//   - 对象删失败回滚保留行，下一轮/下次重跑可重试；
//   - 退出码 0 = 干净（含 dry-run），1 = 有失败。
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"forklift-training/internal/config"
	"forklift-training/internal/db"
	"forklift-training/internal/filestore"
	applogger "forklift-training/internal/logger"
	"forklift-training/internal/portalproduct"
	"forklift-training/internal/storage"
)

const (
	exitClean    = 0
	exitFailures = 1
)

func main() {
	dsn := flag.String("dsn", "", "Postgres 连接串（缺省读 DATABASE_URL）")
	write := flag.Bool("write", false, "执行删除（缺省 dry-run，只清点）")
	flag.Parse()
	os.Exit(runCommand(*dsn, *write, os.Stdout))
}

func runCommand(dsn string, write bool, out io.Writer) int {
	effective := strings.TrimSpace(dsn)
	if effective == "" {
		effective = strings.TrimSpace(os.Getenv(dsnEnvKey))
	}
	if effective == "" {
		fmt.Fprintln(os.Stderr, "回收失败: 缺少连接串：设置 DATABASE_URL 或传 -dsn")
		return exitFailures
	}
	cfg, err := loadConfig(effective)
	if err != nil {
		fmt.Fprintf(os.Stderr, "加载配置失败: %v\n", err)
		return exitFailures
	}
	logger, err := applogger.New(applogger.Config{Level: "info", Format: "console"})
	if err != nil {
		fmt.Fprintf(os.Stderr, "初始化日志失败: %v\n", err)
		return exitFailures
	}
	defer func() { _ = logger.Sync() }()
	gormDB, err := db.InitDB(cfg.DatabaseURL, logger)
	if err != nil {
		fmt.Fprintf(os.Stderr, "回收失败: %v\n", err)
		return exitFailures
	}
	defer db.Close(gormDB, logger)
	st, err := storage.NewStorageFromConfig(cfg)
	if err != nil {
		fmt.Fprintf(os.Stderr, "创建文件存储实例失败: %v\n", err)
		return exitFailures
	}
	files := filestore.NewFileStore(cfg.LibreOfficeSidecarURL, st, logger)
	svc := portalproduct.New(gormDB, files)
	return run(context.Background(), svc, write, out)
}

func run(ctx context.Context, svc *portalproduct.Service, write bool, out io.Writer) int {
	fmt.Fprintf(out, "=== 官网产品图片回收\n=== 模式：%s\n", modeLabel(write))
	report, err := svc.CleanupMedia(ctx, portalproduct.CleanupOptions{Write: write})
	if err != nil {
		fmt.Fprintf(os.Stderr, "回收未全部完成: %v\n", err)
	}
	fmt.Fprintf(out, "过期导入批次: 将清 %d / 已清 %d\n", report.ExpiredBatches, report.ExpiredBatchesRemoved)
	fmt.Fprintf(out, "孤儿媒体: %d 行 / %d 字节；已删 %d 行，对象 %d 个\n",
		report.OrphanMedia, report.OrphanMediaBytes, report.OrphanMediaRowsRemoved, report.OrphanObjectsRemoved)
	fmt.Fprintf(out, "前缀差集对象: 清理 %d 个；遗留行（storage_url 为空）跳过 %d 行；删除失败 %d\n",
		report.PrefixObjectsRemoved, report.SkippedLegacy, report.DeleteFailures)
	if report.DryRun {
		fmt.Fprint(out, "确认无误后加 -write 执行删除。\n")
	}
	if err != nil || report.DeleteFailures > 0 {
		return exitFailures
	}
	return exitClean
}

func modeLabel(write bool) string {
	if write {
		return "写入（真删对象与行）"
	}
	return "dry-run（只清点，不删任何东西）"
}

const dsnEnvKey = "DATABASE_URL"

func loadConfig(dsn string) (*config.Config, error) {
	if strings.TrimSpace(dsn) == "" {
		return config.Load()
	}
	previous, had := os.LookupEnv(dsnEnvKey)
	if err := os.Setenv(dsnEnvKey, dsn); err != nil {
		return nil, err
	}
	defer func() {
		if had {
			_ = os.Setenv(dsnEnvKey, previous)
			return
		}
		_ = os.Unsetenv(dsnEnvKey)
	}()
	return config.Load()
}
