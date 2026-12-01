// Command backfill-docx-blocks 给存量已发布的 Word 文章补上移动端正文块（票 #2981 / ADR-0114）。
//
// 背景：`content_type=docx` 的文章自 #2974 起在上传那一刻就转出正文块，手机才读得到正文。
// 上线前已经在库里的那批文章没有转换产物，读者端只能拿到下载卡 —— 本命令就是那一次批量补转。
//
// 口径：
//   - 只收「已发布（status=1）且 docx_url 非空」的文章：草稿在发布那一刻就会被
//     Service.Publish 的补转接手，不该在这里先烧一份 LibreOffice 时间；
//   - 默认 dry-run，只清点；-write 才转换并落库；
//   - 幂等：已就绪的一个字节都不动；同一份原文被多篇引用时只转一次；
//   - 可续跑：本命令从不先写「转换中」，所以中途被打断只留下「还没有记录」或上一次的状态，
//     重跑自然接着补，不会从头再来；
//   - 转换**同步**逐份跑完（理由见 featured.Service.BackfillDocxContents 的注释：网页路径
//     必须异步，而 CLI 一拍两散会掐掉在飞的转换，留下无法收敛的「转换中」）；
//   - 单份失败只记进清单，整批继续；退出码区分「干净收工」与「还要有人看」。
//
// 用例与退出码约定见 main_test.go。
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"forklift-training/internal/config"
	"forklift-training/internal/db"
	"forklift-training/internal/featured"
	"forklift-training/internal/filestore"
	applogger "forklift-training/internal/logger"
	"forklift-training/internal/storage"
)

// 退出码。运维按它决定「关窗」还是「去看清单」，所以三档要分得开：
// 有失败要人去查原因，残留转换中没有失败但同样不能算收工（重跑一遍即可）。
const (
	exitClean    = 0
	exitFailures = 1
	exitPending  = 2
)

func main() {
	dsn := flag.String("dsn", "", "Postgres 连接串（缺省读 DATABASE_URL）")
	write := flag.Bool("write", false, "落库（缺省 dry-run，只清点不转换）")
	flag.Parse()

	os.Exit(runCommand(*dsn, *write, os.Stdout))
}

// runCommand 装配依赖 → 跑一轮 → 返回退出码。
func runCommand(dsn string, write bool, out io.Writer) int {
	effective := strings.TrimSpace(dsn)
	if effective == "" {
		effective = strings.TrimSpace(os.Getenv(dsnEnvKey))
	}
	if err := validateDSN(effective); err != nil {
		fmt.Fprintf(os.Stderr, "补转失败: %v\n", err)
		return exitFailures
	}

	// -dsn 只覆盖「库在哪」：sidecar 地址、存储驱动与凭证必须与服务进程同一份，
	// 否则产物会落到读者取不到的地址上。覆盖发生在 Load **之前**（理由见 loadConfig）。
	cfg, err := loadConfig(dsn)
	if err != nil {
		fmt.Fprintf(os.Stderr, "加载配置失败: %v\n", err)
		return exitFailures
	}

	// 与 cmd/server 的日志同源：补转要打 Sidecar，出错时运维第一件事是看配置对不对。
	logger, err := applogger.New(applogger.Config{Level: "info", Format: "console"})
	if err != nil {
		fmt.Fprintf(os.Stderr, "初始化日志失败: %v\n", err)
		return exitFailures
	}
	defer func() { _ = logger.Sync() }()

	gormDB, err := db.InitDB(cfg.DatabaseURL, logger)
	if err != nil {
		// 不再加前缀：InitDB 自己已经说了「连接数据库失败: …」，套两层只会
		// 让人以为中间还有一层被吞掉的错误。
		fmt.Fprintf(os.Stderr, "补转失败: %v\n", err)
		return exitFailures
	}
	defer db.Close(gormDB, logger)

	st, err := storage.NewStorageFromConfig(cfg)
	if err != nil {
		fmt.Fprintf(os.Stderr, "创建文件存储实例失败: %v\n", err)
		return exitFailures
	}
	if cfg.LibreOfficeSidecarURL == "" {
		// 不是硬错（本地存储也可能读得出来），但转换全靠它：提前说清，
		// 比让运维读一屏「docx 转换服务未配置」便宜。
		fmt.Fprintln(os.Stderr, "警告：LIBREOFFICE_SIDECAR_URL 为空，所有转换都会失败")
	}
	svc := featured.NewService(gormDB, filestore.NewFileStore(cfg.LibreOfficeSidecarURL, st, logger), logger)
	return run(svc, write, out)
}

// run 跑一轮并打印清单，返回退出码。
// 拆出来是为了让用例能注入替身服务与内存缓冲：runCommand 只负责装配。
func run(svc *featured.Service, write bool, out io.Writer) int {
	fmt.Fprintf(out, "=== docx 正文块补转（#2981）\n=== 模式：%s\n", modeLabel(write))

	// 逐份打进度：一份 Word 要几十秒，长批全程静默会让运维以为卡死。
	progress := func(item featured.DocxBackfillItem) {
		fmt.Fprintf(out, "  [%s] content_id=%d %s %s%s\n",
			item.Outcome, item.ContentID, item.Title, item.DocxURL, reasonSuffix(item.Reason))
	}
	report, err := svc.BackfillDocxContents(featured.DocxBackfillOptions{Write: write, OnItem: progress})
	if err != nil {
		fmt.Fprintf(os.Stderr, "补转失败: %v\n", err)
		return exitFailures
	}
	printSummary(out, report)
	return exitCodeOf(report)
}

// exitCodeOf 报告 → 退出码。
func exitCodeOf(report *featured.DocxBackfillReport) int {
	if report.Failed() > 0 {
		return exitFailures
	}
	if report.Pending > 0 {
		return exitPending
	}
	return exitClean
}

func modeLabel(write bool) string {
	if write {
		return "写入（同步逐份转换，跑完才退出）"
	}
	return "dry-run（只清点，不转换、不落库）"
}

func reasonSuffix(reason string) string {
	if strings.TrimSpace(reason) == "" {
		return ""
	}
	return "  原因: " + reason
}

// printSummary 打合计与失败清单。
//
// 失败清单单独再列一遍而不只是「在上面那些行里找」：长批的失败行散在几百行进度里，
// 而运维真正要抄走的就是这几条。
func printSummary(out io.Writer, report *featured.DocxBackfillReport) {
	fmt.Fprintf(out, "\n=== 合计：%d 篇 / %d 份原文；", len(report.Items), report.Files)
	if report.DryRun {
		fmt.Fprintf(out, "将补转 %d，已就绪 %d\n", report.WouldConvert(), report.Skipped())
		fmt.Fprint(out, "确认无误后加 -write 落库。重跑本命令只会补上没成的那些（幂等）。\n")
		return
	}
	fmt.Fprintf(out, "补转 %d，已就绪 %d，失败 %d，残留转换中 %d 份\n",
		report.Converted(), report.Skipped(), report.Failed(), report.Pending)

	if failures := report.Failures(); len(failures) > 0 {
		fmt.Fprintf(out, "\n=== 失败清单（%d 篇）—— 原文仍可下载，读者端显示下载卡：\n", len(failures))
		for _, item := range failures {
			fmt.Fprintf(out, "  content_id=%d %s %s\n      原因: %s\n",
				item.ContentID, item.Title, item.DocxURL, item.Reason)
		}
		fmt.Fprint(out, "处理：先看上面的原因（多为 sidecar 忙或文档本身损坏），修好后重跑本命令即可。\n")
	}
	if report.Pending > 0 {
		fmt.Fprintf(out, "\n=== 仍有 %d 份停在「转换中」：本进程已同步跑完，说明期间有别的进程重排了这批文件。"+
			"重跑一次本命令即可收敛。\n", report.Pending)
	}
}

// validateDSN 连接串是唯一必填项：干跑也要连库（候选名单来自库），
// 缺它时报错要指名到环境变量，而不是让人去翻文档。
func validateDSN(dsn string) error {
	if strings.TrimSpace(dsn) == "" {
		return errors.New("缺少连接串：设置 DATABASE_URL 或传 -dsn")
	}
	return nil
}

// dsnEnvKey 连接串的环境变量名（config.Load 与 -dsn 覆盖都指向它）。
const dsnEnvKey = "DATABASE_URL"

// loadConfig 加载配置，并让 -dsn 与 DATABASE_URL 具同等效力。
//
// 覆盖必须发生**在 Load 之前**：config.Load 内部就用 cfg.Validate() 校验，
// 而 production 下 DATABASE_URL 是必填项——先 Load 再赋值的写法在开发环境（不校验）
// 能跑通，却让文档里承诺的 `-dsn` 在生产恰好失效（那时它本来就不需要）。这里借环境变量
// 通道覆盖并在返回前还原，不必给 config 包开一个只为一个命令行工具服务的重载。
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
