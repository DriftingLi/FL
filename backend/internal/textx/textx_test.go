package textx

import "testing"

func TestSnippet(t *testing.T) {
	cases := []struct {
		name string
		in   string
		n    int
		want string
	}{
		{"短于上限原样返回", "短文本", 10, "短文本"},
		{"等于上限原样返回", "正好六个字", 6, "正好六个字"},
		{"超上限按 rune 截断加省略号", "一二三四五六七八", 4, "一二三四…"},
		{"空串", "", 3, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Snippet(tc.in, tc.n); got != tc.want {
				t.Fatalf("Snippet(%q, %d) = %q, want %q", tc.in, tc.n, got, tc.want)
			}
		})
	}
}

// TestEscapeLike 锁三条字面性判据（#3289 / #980）：反斜杠先被转义（否则后续替换会二次转义），
// % 与 _ 各自加反斜杠，普通字符原样。
func TestEscapeLike(t *testing.T) {
	cases := []struct{ name, in, want string }{
		{"普通文本原样", "叉车维修", "叉车维修"},
		{"百分号转义", "100%", `100\%`},
		{"下划线转义", "a_b", `a\_b`},
		{"反斜杠先转义", `a\b`, `a\\b`},
		{"反斜杠加百分号不二次转义", `\%`, `\\\%`},
		{"空串", "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := EscapeLike(tc.in); got != tc.want {
				t.Fatalf("EscapeLike(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

// TestLikePattern 锁「两侧转小写 + 首尾通配 + 元字符字面」这条合成口径：
// 五个调用方（论坛/商城/课程/简历/岗位）都靠它，改错一处会同时改变五处搜索语义。
func TestLikePattern(t *testing.T) {
	cases := []struct{ name, in, want string }{
		{"转小写并加两侧通配", "ForkLift", "%forklift%"},
		{"元字符仍按字面", "A%B", `%a\%b%`},
		{"空串只有通配符", "", "%%"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := LikePattern(tc.in); got != tc.want {
				t.Fatalf("LikePattern(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}
