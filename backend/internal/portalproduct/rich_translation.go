package portalproduct

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

var technical = regexp.MustCompile(`[A-Z][A-Z0-9-]*[0-9][A-Za-z0-9.-]*|[A-Z]{2,}|[0-9]+(?:[.,×][0-9]+)*(?:[A-Za-z%]+(?:/[0-9]+[A-Za-z]+)?)?`)
var markers = regexp.MustCompile(`⟦[^⟧]*⟧`)

func richSource(doc *RichDocument) string {
	blocks, err := doc.blocks()
	if err != nil {
		return ""
	}
	var buf strings.Builder
	n := 0
	for i, b := range blocks {
		fmt.Fprintf(&buf, "⟦p%d⟧", i)
		for _, t := range b.Content {
			if t.Type == "hardBreak" {
				buf.WriteString("⟦br⟧")
				continue
			}
			if len(t.Marks) > 0 {
				buf.WriteString("⟦B⟧")
			}
			buf.WriteString(technical.ReplaceAllStringFunc(t.Text, func(string) string { n++; return fmt.Sprintf("⟦T%d⟧", n) }))
			if len(t.Marks) > 0 {
				buf.WriteString("⟦/B⟧")
			}
		}
	}
	return buf.String()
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
	out := doc.clone()
	blocks, err := out.blocks()
	if err != nil {
		return nil, ""
	}
	plain, _ := doc.plain()
	var params []string
	for _, b := range blocks {
		for _, t := range b.Content {
			params = append(params, technical.FindAllString(t.Text, -1)...)
		}
	}
	source := richSource(doc)
	if !slices.Equal(markerShape(source), markerShape(value)) {
		return nil, ""
	}
	if !strings.HasPrefix(value, "⟦p0⟧") {
		return nil, ""
	}
	for i, b := range blocks {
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
		original := b.Content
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
			default:
				var idx int
				if _, e := fmt.Sscanf(tag, "⟦T%d⟧", &idx); e != nil || idx < 1 || idx > len(params) {
					return nil, ""
				}
				part = params[idx-1] + part
			}
		}
		if bold || len(original) > 0 && len(b.Content) == 0 {
			return nil, ""
		}
	}
	text, err := out.plain()
	if err != nil || utf8.RuneCountInString(text) > 2000 || !numberMatch(plain, text) {
		return nil, ""
	}
	return out, text
}

func richMismatch(d Fields, key string) bool {
	if !strings.HasPrefix(key, "description_") || d.Rich == nil {
		return false
	}
	target := *d.rich(key)
	if target == nil {
		return true
	}
	if len(d.Rich.Content) != len(target.Content) {
		return true
	}
	for i, b := range d.Rich.Content {
		if target.Content[i].Type != b.Type {
			return true
		}
	}
	shape := func(doc *RichDocument) []string {
		tokens := markerShape(richSource(doc))
		return slices.DeleteFunc(tokens, func(token string) bool { return strings.HasPrefix(token, "⟦T") })
	}
	return !slices.Equal(shape(d.Rich), shape(target))
}

func missingTechnical(source, value string) bool {
	for _, id := range technical.FindAllString(source, -1) {
		if latinLetter.MatchString(id) && !strings.Contains(value, id) {
			return true
		}
	}
	return false
}
