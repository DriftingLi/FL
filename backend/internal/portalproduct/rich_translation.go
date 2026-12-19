package portalproduct

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

var technical = regexp.MustCompile(`[A-Z][A-Z0-9-]*[0-9][A-Za-z0-9.-]*|[A-Z]{2,}|[0-9]+(?:[.,×][0-9]+)*(?:[A-Za-z%]+(?:/[0-9]+[A-Za-z]+)?)?`)
var markers = regexp.MustCompile(`⟦[^⟧]*⟧`)

// blockBreak removes line breaks the model adds next to paragraph or hard-break markers:
// those markers already carry the only line boundaries. Other inserted line breaks become
// a single space instead of silently merging words or failing the whole translation.
var blockBreak = regexp.MustCompile(`[ \t]*[\r\n]+[ \t]*(⟦(?:p[0-9]+|br)⟧)`)
var blockBreakAfter = regexp.MustCompile(`(⟦(?:p[0-9]+|br)⟧)[ \t]*[\r\n]+[ \t]*`)
var lineBreak = regexp.MustCompile(`[ \t]*[\r\n]+[ \t]*`)

// Literal brackets typed by an editor must not look like translation markers.
var literalMarker = strings.NewReplacer("⟦", "⟦L⟧", "⟧", "⟦R⟧")

func richText(value string) string { return literalMarker.Replace(value) }

func richSource(doc *RichDocument) string {
	blocks, err := doc.blocks()
	if err != nil {
		return ""
	}
	var buf strings.Builder
	n := 0
	for i, b := range textBlocks(blocks) {
		fmt.Fprintf(&buf, "⟦p%d⟧", i)
		for _, t := range b.Content {
			if t.Type == "hardBreak" {
				buf.WriteString("⟦br⟧")
				continue
			}
			if len(t.Marks) > 0 {
				buf.WriteString("⟦B⟧")
			}
			buf.WriteString(technical.ReplaceAllStringFunc(richText(t.Text), func(string) string { n++; return fmt.Sprintf("⟦T%d⟧", n) }))
			if len(t.Marks) > 0 {
				buf.WriteString("⟦/B⟧")
			}
		}
	}
	return buf.String()
}

// textBlocks keeps the blocks that carry visible text. A block without text has nothing to
// translate: it gets no marker and is restored from the source when the translation decodes.
func textBlocks(blocks []*RichNode) []*RichNode {
	var out []*RichNode
	for _, b := range blocks {
		if hasVisibleText(b.Content) {
			out = append(out, b)
		}
	}
	return out
}

func markerShape(value string) []string {
	var shape []string
	count := 0
	for _, token := range markers.FindAllString(value, -1) {
		if token == "⟦B⟧" || token == "⟦/B⟧" {
			count++
			continue
		}
		if strings.HasPrefix(token, "⟦p") {
			shape = append(shape, fmt.Sprint(count))
			count = 0
		}
		shape = append(shape, token)
	}
	return append(shape, fmt.Sprint(count))
}

func decodeRich(doc *RichDocument, value string) (*RichDocument, string) {
	// The markers already encode every boundary present in the source. Raw line breaks
	// are model formatting noise: drop them next to block markers and fold the rest.
	value = strings.TrimSpace(value)
	value = blockBreak.ReplaceAllString(value, "$1")
	value = blockBreakAfter.ReplaceAllString(value, "$1")
	value = lineBreak.ReplaceAllString(value, " ")
	out := doc.clone()
	blocks, err := out.blocks()
	if err != nil {
		return nil, ""
	}
	var params []string
	for _, b := range blocks {
		for _, t := range b.Content {
			params = append(params, technical.FindAllString(richText(t.Text), -1)...)
		}
	}
	source := richSource(doc)
	if !slices.Equal(markerShape(source), markerShape(value)) {
		return nil, ""
	}
	if !strings.HasPrefix(value, "⟦p0⟧") {
		return nil, ""
	}
	for i, b := range textBlocks(blocks) {
		prefix := fmt.Sprintf("⟦p%d⟧", i)
		if !strings.HasPrefix(value, prefix) {
			return nil, ""
		}
		value = strings.TrimPrefix(value, prefix)
		part, rest, found := strings.Cut(value, fmt.Sprintf("⟦p%d⟧", i+1))
		if found {
			value = value[len(part):]
		} else {
			value = rest
		}
		b.Content = nil
		bold := false
		startBold := 0
		for len(part) > 0 {
			loc := markers.FindStringIndex(part)
			if loc == nil {
				loc = []int{len(part), len(part)}
			}
			if loc[0] > 0 {
				t := RichNode{Type: "text", Text: part[:loc[0]]}
				if bold {
					t.Marks = []RichMark{{Type: "bold"}}
				}
				b.Content = append(b.Content, t)
			}
			tag := part[loc[0]:loc[1]]
			part = part[loc[1]:]
			switch tag {
			case "":
			case "⟦B⟧":
				if bold {
					return nil, ""
				}
				startBold = len(b.Content)
				bold = true
			case "⟦/B⟧":
				if !bold || startBold == len(b.Content) {
					return nil, ""
				}
				bold = false
			case "⟦br⟧":
				b.Content = append(b.Content, RichNode{Type: "hardBreak"})
			case "⟦L⟧", "⟦R⟧":
				literal := "⟦"
				if tag == "⟦R⟧" {
					literal = "⟧"
				}
				node := RichNode{Type: "text", Text: literal}
				if bold {
					node.Marks = []RichMark{{Type: "bold"}}
				}
				b.Content = append(b.Content, node)
			default:
				var idx int
				if _, e := fmt.Sscanf(tag, "⟦T%d⟧", &idx); e != nil || idx < 1 || idx > len(params) {
					return nil, ""
				}
				part = params[idx-1] + part
			}
		}
		if bold || !hasVisibleText(b.Content) {
			return nil, ""
		}
	}
	// Numbers and length are judged by the caller's checkTranslation, so the reason matches
	// what a plain-text translation of the same answer would report.
	text, err := out.plain()
	if err != nil {
		return nil, ""
	}
	return out, text
}

func hasVisibleText(nodes []RichNode) bool {
	for _, node := range nodes {
		if strings.TrimSpace(node.Text) != "" {
			return true
		}
	}
	return false
}

func richNodeHasText(n RichNode) bool {
	if strings.TrimSpace(n.Text) != "" {
		return true
	}
	for _, child := range n.Content {
		if richNodeHasText(child) {
			return true
		}
	}
	return false
}

// withoutEmptyBlocks 忽略空白段落：历史译文在段间多插一个空段落不算排版异常。
func withoutEmptyBlocks(doc *RichDocument) *RichDocument {
	out := &RichDocument{Type: doc.Type}
	for _, n := range doc.Content {
		if richNodeHasText(n) {
			out.Content = append(out.Content, n)
		}
	}
	return out
}

func hasHardBreak(nodes []RichNode) bool {
	for _, n := range nodes {
		if n.Type == "hardBreak" {
			return true
		}
	}
	return false
}

// splitHardBreakParagraphs 把「一个段落里用 hardBreak 分行」的老译文拆成等价段落再比较。
// 源文是多段、老译文写成一段多行时不算排版异常。
func splitHardBreakParagraphs(doc *RichDocument) *RichDocument {
	out := &RichDocument{Type: doc.Type}
	for _, n := range doc.Content {
		if (n.Type == "paragraph" || n.Type == "heading") && hasHardBreak(n.Content) {
			cur := RichNode{Type: n.Type, Attrs: n.Attrs}
			for _, c := range n.Content {
				if c.Type == "hardBreak" {
					if len(cur.Content) > 0 {
						out.Content = append(out.Content, cur)
						cur = RichNode{Type: n.Type, Attrs: n.Attrs}
					}
					continue
				}
				cur.Content = append(cur.Content, c)
			}
			if len(cur.Content) > 0 {
				out.Content = append(out.Content, cur)
			}
			continue
		}
		out.Content = append(out.Content, n)
	}
	return out
}

func richMismatch(d Fields, key string) bool {
	if !strings.HasPrefix(key, "description_") || d.Rich == nil {
		return false
	}
	target := *d.rich(key)
	if target == nil {
		return true
	}
	source := withoutEmptyBlocks(splitHardBreakParagraphs(d.Rich))
	translated := withoutEmptyBlocks(splitHardBreakParagraphs(target))
	if len(source.Content) != len(translated.Content) {
		return true
	}
	for i, b := range source.Content {
		if translated.Content[i].Type != b.Type {
			return true
		}
	}
	shape := func(doc *RichDocument) []string {
		tokens := markerShape(richSource(doc))
		return slices.DeleteFunc(tokens, func(token string) bool { return strings.HasPrefix(token, "⟦T") })
	}
	return !slices.Equal(shape(source), shape(translated))
}

// technicalLower 与 technical 同形，用于已经把两侧文本转成小写可比形态的调用。
var technicalLower = regexp.MustCompile(strings.ToLower(technical.String()))

// missingTechnical 只追「数字+字母」的型号型技术串；纯字母缩写（LED、MPa）按语言正常翻译。
func missingTechnical(source, value string) bool {
	for _, id := range technicalLower.FindAllString(source, -1) {
		if !digit.MatchString(id) || !latinLetter.MatchString(id) || specToken.MatchString(id) {
			continue
		}
		if !strings.Contains(value, id) {
			return true
		}
	}
	return false
}
