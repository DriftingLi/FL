// Command backfill-portal-product-media 把官网产品图片从 PG bytea 搬到对象存储（经 sidecar 转 WebP）。
//
// 口径：
//   - 默认 dry-run，只清点；-write 才转换、上传并更新 storage_url/byte_size/type；
//   - 幂等：只处理 storage_url=” 的行，已回填的一律跳过；
//   - 不清空 content（双读窗口）；drop 列单独一次迁移 000101；
//   - 单行失败只记进清单，整批继续；退出码 0 = 干净，1 = 有失败。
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
	write := flag.Bool("write", false, "落对象存储并更新元数据（缺省 dry-run，只清点）")
	batch := flag.Int("batch", 50, "每批拉取的行数")
	flag.Parse()
	os.Exit(runCommand(*dsn, *write, *batch, os.Stdout))
}

func runCommand(dsn string, write bool, batch int, out io.Writer) int {
	effective := strings.TrimSpace(dsn)
	if effective == "" {
		effective = strings.TrimSpace(os.Getenv(dsnEnvKey))
	}
	if effective == "" {
		fmt.Fprintln(os.Stderr, "回填失败: 缺少连接串：设置 DATABASE_URL 或传 -dsn")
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
		fmt.Fprintf(os.Stderr, "回填失败: %v\n", err)
		return exitFailures
	}
	defer db.Close(gormDB, logger)
	st, err := storage.NewStorageFromConfig(cfg)
	if err != nil {
		fmt.Fprintf(os.Stderr, "创建文件存储实例失败: %v\n", err)
		return exitFailures
	}
	if cfg.LibreOfficeSidecarURL == "" {
		fmt.Fprintln(os.Stderr, "警告：LIBREOFFICE_SIDECAR_URL 为空，所有图片都会保留原格式上传")
	}
	files := filestore.NewFileStore(cfg.LibreOfficeSidecarURL, st, logger)
	svc := portalproduct.New(gormDB, files)
	return run(context.Background(), svc, write, batch, out)
}

func run(ctx context.Context, svc *portalproduct.Service, write bool, batch int, out io.Writer) int {
	fmt.Fprintf(out, "=== 官网产品图片回填（对象存储 + WebP）\n=== 模式：%s\n", modeLabel(write))
	report, err := svc.BackfillMedia(ctx, portalproduct.BackfillOptions{
		Write: write,
		Batch: batch,
		OnItem: func(item portalproduct.BackfillItem) {
			if item.Outcome == "failed" {
				fmt.Fprintf(out, "  [failed] %s %s\n", item.ID, item.Reason)
			}
		},
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "回填失败: %v\n", err)
		return exitFailures
	}
	fmt.Fprintf(out, "\n=== %s\n", report.Summary())
	if report.DryRun {
		fmt.Fprint(out, "确认无误后加 -write 落对象存储（不清空 content）。重跑只会补上没成的那些（幂等）。\n")
		return exitClean
	}
	if report.Failed > 0 {
		fmt.Fprintf(out, "\n=== 失败清单（%d 行）—— 修好原因后重跑本命令即可\n", report.Failed)
		for _, item := range report.Items {
			if item.Outcome == "failed" {
				fmt.Fprintf(out, "  %s: %s\n", item.ID, item.Reason)
			}
		}
		return exitFailures
	}
	return exitClean
}

func modeLabel(write bool) string {
	if write {
		return "写入（经 sidecar 转 WebP，逐张落对象存储并更新元数据）"
	}
	return "dry-run（只清点，不调 sidecar、不写对象、不改库）"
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
