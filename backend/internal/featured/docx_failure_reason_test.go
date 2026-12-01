// docx 转换失败原因的**外发面**判据（#2974 AC13 / #2981）。
//
// 为什么单独一份：docxFailureReason 是唯一会把「为什么失败」告诉作者的那句话，它落的库
// （featured_docx_conversion.error）有三个消费面——管理端详情 / 列表悬停、公开详情按状态
// 决定退回哪张卡、补转 CLI 的失败清单（运维按上线文档把它抄进票里）。字符串一旦带上
// 内网地址或主机名，就顺着这三条路各走一遍。
package featured

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"testing"

	"go.uber.org/zap"
	"go.uber.org/zap/zaptest/observer"

	"forklift-training/internal/filestore"
	"forklift-training/internal/storage"
	"forklift-training/internal/testutil"
)

// TestDocxFailureReasonClassifies 三档归类各认自己的形态，未知的一律兜底。
//
// 每条的原始错都是**生产里真出现过或真会出现**的形态（来源：登录日志里的样例、
// libreoffice-sidecar/app.py 的返回串、filestore.ConvertDocx 的错前缀），不是编的。
func TestDocxFailureReasonClassifies(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want string
	}{
		{
			// 本地存储下原文被删/路径不对：*os.PathError，前缀来自 convertDocxViaSidecar。
			name: "原文读不出来",
			err: fmt.Errorf("读取 docx 原文失败: %w",
				errors.New(`open C:\Users\app\static\uploads\featured\docx\nope.docx: The system cannot find the path specified.`)),
			want: docxReasonSourceUnreadable,
		},
		{
			// sidecar 主机名解析不出来（部署里 sidecar 没起、或 compose 网络没通）。
			name: "sidecar 主机名解析失败",
			err: fmt.Errorf("调用 docx 转换服务失败: %w", &url.Error{
				Op:  "Post",
				URL: "http://libreoffice:8000/convert-docx",
				Err: &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("lookup libreoffice: no such host")},
			}),
			want: docxReasonServiceDown,
		},
		{
			// 连接被拒（sidecar 容器在、端口没听）。
			name: "sidecar 连接被拒",
			err: fmt.Errorf("调用 docx 转换服务失败: %w", &url.Error{
				Op:  "Post",
				URL: "http://libreoffice:8000/convert-docx",
				Err: &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("connect: connection refused")},
			}),
			want: docxReasonServiceDown,
		},
		{
			// LibreOffice 几十秒没转完，HTTP client 的 180s 超时。
			name: "sidecar 超时",
			err:  fmt.Errorf("调用 docx 转换服务失败: %w", context.DeadlineExceeded),
			want: docxReasonServiceDown,
		},
		{
			// LIBREOFFICE_SIDECAR_URL 为空（具名哨兵，errors.Is 认得出）。
			name: "sidecar 未配置",
			err:  filestore.ErrDocxConversionUnavailable,
			want: docxReasonServiceDown,
		},
		{
			// sidecar 应答了：这份文档 LibreOffice 转不出来（含 stderr 尾巴）。
			name: "文档本身转不出来",
			err:  errors.New("LibreOffice 转换 docx 失败(rc=1): Error: source file could not be loaded"),
			want: docxReasonDocumentInvalid,
		},
		{
			name: "sidecar 返回空产物",
			err:  errors.New("转换服务未返回正文块"),
			want: docxReasonDocumentInvalid,
		},
		{
			// 谁也没预料到的形态：必须是兜底句，绝不能是原文。
			name: "未知错误",
			err:  errors.New("some unexpected internal state"),
			want: docxReasonUnknown,
		},
		{
			name: "nil 错误也不许给出空原因",
			err:  nil,
			want: docxReasonUnknown,
		},
	}
	for _, c := range cases {
		if got := docxFailureReason(c.err); got != c.want {
			t.Errorf("%s：原因 = %q，期望 %q（原始错: %v）", c.name, got, c.want, c.err)
		}
	}
}

// TestDocxFailureReasonLeaksNoInternals 外发面不得带内部信息。
//
// 这是本组用例的**主断言**：上面那张表验「归到哪一档」，这一条验「不管归到哪一档，
// 作者看到的那句话里都没有 URL scheme / 路径分隔符 / 盘符 / DNS 与连接的字样」。
// 两条分开写，是因为以后加一档新分类时很容易把原文拼进新句子——那样表里全绿，泄漏照旧。
func TestDocxFailureReasonLeaksNoInternals(t *testing.T) {
	// 覆盖「真会泄漏」的形态；这些错里每一条原文都带内部信息。
	errs := []error{
		fmt.Errorf("读取 docx 原文失败: %w",
			errors.New(`open C:\Users\app\static\uploads\featured\docx\nope.docx: The system cannot find the path specified.`)),
		fmt.Errorf("调用 docx 转换服务失败: %w", &url.Error{
			Op:  "Post",
			URL: "http://libreoffice:8000/convert-docx",
			Err: &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("lookup libreoffice: no such host")},
		}),
		fmt.Errorf("写入文档内图片失败: %w", errors.New(`open /data/uploads/featured/docx-media/a.png: permission denied`)),
		fmt.Errorf("解析 docx 转换响应失败: %w", errors.New(`invalid character '<' looking for beginning of value`)),
		errors.New(`Post "http://libreoffice:8000/convert-docx": dial tcp 172.18.0.4:8000: connect: connection refused`),
		errors.New("LibreOffice 转换 docx 失败(rc=1)"),
		errors.New("some unexpected internal state"),
	}
	for _, err := range errs {
		reason := docxFailureReason(err)
		for _, banned := range []struct{ what, needle string }{
			{"URL scheme", "://"},
			{"路径分隔符（POSIX）", "/"},
			{"路径分隔符（Windows）", `\`},
			{"盘符", ":"},
			{"DNS 内部字样", "lookup"},
			{"连接内部字样", "dial"},
			{"文件打开内部字样", "open "},
			{"主机名", "libreoffice"},
			{"内网 IP 段", "172.18."},
			{"临时目录", "/data/"},
		} {
			if strings.Contains(reason, banned.needle) {
				t.Errorf("原因 %q 带出了%s（%q），原始错: %v", reason, banned.what, banned.needle, err)
			}
		}
		if strings.TrimSpace(reason) == "" {
			t.Errorf("原因不能为空，原始错: %v", err)
		}
	}
}

// TestRunDocxConversionLogsRawErrorButServesCleanReason 两条通道各给各的读者：
// 落库/外发的是整理过的那句话，完整错误进日志（运维的诊断面一点没丢）。
//
// 注入的是**生产那条路上真会出现的形状**（filestore.ConvertDocx 用 %w 包的 *url.Error）：
// 拿一句纯文本错误来测会绕过错误类型判据，测出来的「归类正确」不代表真实路径上正确。
func TestRunDocxConversionLogsRawErrorButServesCleanReason(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	fileSvc := filestore.NewFileStore("", storage.NewLocalStorage(t.TempDir()), zap.NewNop())
	stub := &docxConversionStub{}
	core, logs := observer.New(zap.WarnLevel)
	svc := NewService(db, fileSvc, zap.New(core),
		WithDocxConverter(stub.convert), WithSynchronousDocxConversion())
	res := uploadDocx(t, svc, "坏稿.docx")

	stub.failErr = fmt.Errorf("调用 docx 转换服务失败: %w", &url.Error{
		Op:  "Post",
		URL: "http://libreoffice:8000/convert-docx",
		Err: &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("lookup libreoffice: no such host")},
	})
	svc.RunDocxConversion(res.DocxURL, nil)

	row := conversionRow(t, db, res.DocxURL)
	if row.Status != DocxConvertFailed {
		t.Fatalf("状态 = %q，期望 failed", row.Status)
	}
	if row.Error != docxReasonServiceDown {
		t.Errorf("落库原因 = %q，期望 %q", row.Error, docxReasonServiceDown)
	}
	if strings.Contains(row.Error, "lookup libreoffice") {
		t.Errorf("落库原因带出了内网主机名: %q", row.Error)
	}

	// 日志面：原始错误必须还在（运维定位靠它），否则这次「收口」等于把诊断面也一起收了。
	logged := ""
	for _, entry := range logs.All() {
		logged += entry.Message
		for _, field := range entry.ContextMap() {
			logged += " " + fmt.Sprint(field)
		}
	}
	if !strings.Contains(logged, "lookup libreoffice") {
		t.Errorf("日志里没有原始错误（运维要靠它定位），实际日志: %s", logged)
	}
	if !strings.Contains(logged, "docx 转换失败") {
		t.Errorf("日志里没有失败那条 Warn，实际日志: %s", logged)
	}
}

// TestDocxFailureReasonOnBackfillReportKeepsClean 补转 CLI 的失败清单是同一句话的第二个消费面：
// 运维按上线文档把它抄进票/PR，所以它也该是干净的那句。
func TestDocxFailureReasonOnBackfillReportKeepsClean(t *testing.T) {
	svc, db, stub := newDocxBackfillSvc(t)
	url := fakeDocxURL("坏.docx")
	seedBackfillRow(t, db, "坏稿", FeaturedContentTypeDocx, url, 1)
	stub.failOn[url] = fmt.Errorf("读取 docx 原文失败: %w",
		errors.New(`open C:\Users\app\featured\docx\坏.docx: The system cannot find the path specified.`))

	report := runBackfill(t, svc)
	failures := report.Failures()
	if len(failures) != 1 {
		t.Fatalf("失败清单 %d 条，期望 1 条: %+v", len(failures), failures)
	}
	if failures[0].Reason != docxReasonSourceUnreadable {
		t.Errorf("失败原因 = %q，期望 %q", failures[0].Reason, docxReasonSourceUnreadable)
	}
	if strings.Contains(failures[0].Reason, `C:\`) || strings.Contains(failures[0].Reason, "open ") {
		t.Errorf("失败清单里带出了本机路径: %q", failures[0].Reason)
	}
}
