package portalproduct

import (
	"context"
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

type TranslationModel = translationModel

func CategoryIncludes(parent, key string) bool {
	return parent == key || slices.Contains(categorySubtree(parent), key)
}
func (d *RichDocument) Plain() (string, error) { return d.plain() }

// TranslateBlock translates long documents in paragraph-sized segments without letting the model change list structure.
func TranslateBlock(ctx context.Context, m TranslationModel, lang, title, source string, doc *RichDocument) (string, *RichDocument, error) {
	if !containsHan(source) {
		return source, doc, nil
	}
	if utf8.RuneCountInString(source) <= 600 {
		return translateSection(ctx, m, lang, title, source, doc)
	}
	plain := doc == nil
	if plain {
		doc = paragraphs(source)
	}
	result := doc.clone()
	nodes, err := result.blocks()
	if err != nil {
		return "", nil, err
	}
	// Formatting boundaries are not translation boundaries. Pack complete
	// paragraphs into each request and restore them into the original list tree.
	for i := 0; i < len(nodes); {
		group := &RichDocument{Type: "doc"}
		size := 0
		start := i
		for i < len(nodes) {
			line := nodes[i]
			length := 0
			for _, part := range line.Content {
				length += max(1, utf8.RuneCountInString(part.Text))
			}
			if size+length > 600 {
				break
			}
			group.Content = append(group.Content, *line)
			size += length + 1
			i++
		}
		if start == i {
			if err := translateLongParagraph(ctx, m, lang, title, nodes[i]); err != nil {
				return "", nil, err
			}
			i++
			continue
		}
		text, err := group.plain()
		if err != nil {
			return "", nil, err
		}
		if !containsHan(text) {
			continue
		}
		_, translated, err := translateSection(ctx, m, lang, title, text, group)
		if err != nil {
			return "", nil, err
		}
		for j, block := range translated.Content {
			nodes[start+j].Content = block.Content
		}
	}
	value, err := result.plain()
	if plain {
		result = nil
	}
	return value, result, err
}

// Split only oversized paragraphs. Keep inline marks and avoid cutting a
// contiguous ASCII model or unit in two at the request boundary.
func translateLongParagraph(ctx context.Context, m TranslationModel, lang, title string, node *RichNode) error {
	var text []rune
	for _, part := range node.Content {
		if part.Type == "hardBreak" {
			text = append(text, '\n')
		} else {
			text = append(text, []rune(part.Text)...)
		}
	}
	var out []RichNode
	parts := slices.Clone(node.Content)
	for len(text) > 0 {
		end := min(550, len(text))
		if end < len(text) {
			for i := end - 1; i >= 250; i-- {
				if strings.ContainsRune("。！？；， \n", text[i]) {
					end = i + 1
					break
				}
			}
			for end < len(text) && text[end-1] < 128 && text[end] < 128 && text[end-1] > ' ' && text[end] > ' ' {
				end++
			}
		}
		line := RichNode{Type: "paragraph"}
		for left := end; left > 0; {
			part := parts[0]
			if part.Type == "hardBreak" {
				left--
				parts = parts[1:]
			} else {
				runes := []rune(part.Text)
				n := min(len(runes), left)
				part.Text = string(runes[:n])
				if n < len(runes) {
					parts[0].Text = string(runes[n:])
				} else {
					parts = parts[1:]
				}
				left -= n
			}
			line.Content = append(line.Content, part)
		}
		piece := string(text[:end])
		text = text[end:]
		if containsHan(piece) {
			doc := &RichDocument{Type: "doc", Content: []RichNode{line}}
			_, translated, err := translateSection(ctx, m, lang, title, piece, doc)
			if err != nil {
				return err
			}
			line = translated.Content[0]
		}
		if len(out) > 0 && len(line.Content) > 0 {
			prev, next := out[len(out)-1], line.Content[0]
			if prev.Type == "text" && next.Type == "text" && !strings.HasSuffix(prev.Text, " ") && !strings.HasPrefix(next.Text, " ") {
				out = append(out, RichNode{Type: "text", Text: " "})
			}
		}
		out = append(out, line.Content...)
	}
	node.Content = out
	return nil
}

func translateSection(ctx context.Context, m TranslationModel, lang, title, source string, doc *RichDocument) (string, *RichDocument, error) {
	k := "description_" + lang
	d := Fields{NameZH: title, Description: source, Rich: doc}
	input := source
	if doc != nil {
		var err error
		d.Description, err = doc.plain()
		if err != nil {
			return "", nil, err
		}
		input = richSource(doc)
	}
	out, err := translateLanguage(ctx, m, map[string]string{k: input}, lang, d, nil, map[string]string{})
	if err != nil {
		return "", nil, err
	}
	if out[k] == "" {
		return "", nil, errors.New("译文校验未通过")
	}
	if doc != nil {
		r, t := decodeRich(doc, out[k])
		return t, r, nil
	}
	return out[k], nil, nil
}
