package portalproduct

import (
	"bytes"
	"encoding/json"
	"reflect"
	"strings"
)

type RichNode struct {
	Type    string         `json:"type"`
	Attrs   map[string]int `json:"attrs,omitempty" extensions:"x-optional"`
	Content []RichNode     `json:"content,omitempty" extensions:"x-optional"`
	Marks   []RichMark     `json:"marks,omitempty" extensions:"x-optional"`
	Text    string         `json:"text,omitempty" extensions:"x-optional"`
}
type RichMark struct {
	Type string `json:"type"`
}
type RichDocument struct {
	Type    string     `json:"type"`
	Content []RichNode `json:"content"`
}

func (d *RichDocument) UnmarshalJSON(data []byte) error {
	type document RichDocument
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	return dec.Decode((*document)(d))
}

func (d *RichDocument) blocks() ([]*RichNode, error) {
	invalid := InputError("简介格式不正确")
	if d == nil || d.Type != "doc" || len(d.Content) == 0 {
		return nil, invalid
	}
	var blocks []*RichNode
	for i := range d.Content {
		n := &d.Content[i]
		if n.Text != "" || len(n.Marks) > 0 {
			return nil, invalid
		}
		switch n.Type {
		case "paragraph", "heading":
			blocks = append(blocks, n)
		case "bulletList", "orderedList":
			if len(n.Content) == 0 || len(n.Attrs) > 0 && (n.Type != "orderedList" || len(n.Attrs) != 1 || n.Attrs["start"] != 1) {
				return nil, invalid
			}
			for j := range n.Content {
				item := &n.Content[j]
				if item.Type != "listItem" || item.Text != "" || len(item.Attrs)+len(item.Marks) != 0 || len(item.Content) != 1 || item.Content[0].Type != "paragraph" {
					return nil, invalid
				}
				blocks = append(blocks, &item.Content[0])
			}
		default:
			return nil, invalid
		}
	}
	if len(blocks) > 2001 {
		return nil, invalid
	}
	for _, b := range blocks {
		if b.Text != "" || len(b.Marks) > 0 || b.Type == "heading" && (len(b.Attrs) != 1 || b.Attrs["level"] != 3) || b.Type == "paragraph" && len(b.Attrs) > 0 {
			return nil, invalid
		}
		for _, t := range b.Content {
			if len(t.Attrs)+len(t.Content) > 0 || len(t.Marks) > 1 || len(t.Marks) == 1 && t.Marks[0].Type != "bold" {
				return nil, invalid
			}
			if t.Type == "hardBreak" && t.Text == "" && len(t.Marks) == 0 {
				continue
			}
			if t.Type != "text" || t.Text == "" || strings.ContainsAny(t.Text, "\r\n") {
				return nil, invalid
			}
		}
	}
	return blocks, nil
}
func (d *RichDocument) plain() (string, error) {
	blocks, err := d.blocks()
	if err != nil {
		return "", err
	}
	var lines []string
	for _, b := range blocks {
		var line strings.Builder
		for _, t := range b.Content {
			if t.Type == "hardBreak" {
				line.WriteByte('\n')
			} else {
				line.WriteString(t.Text)
			}
		}
		lines = append(lines, line.String())
	}
	return strings.TrimSpace(strings.Join(lines, "\n")), nil
}
func (d *RichDocument) clone() *RichDocument {
	if d == nil {
		return nil
	}
	data, _ := json.Marshal(d)
	var out RichDocument
	if json.Unmarshal(data, &out) != nil {
		return nil
	}
	return &out
}
func (f *Fields) rich(key string) **RichDocument {
	switch key {
	case "description_en":
		return &f.RichEN
	case "description_ru":
		return &f.RichRU
	}
	return &f.Rich
}
func (f *Fields) normalizeRich() error {
	for k, t := range map[string]*string{"description": &f.Description, "description_en": &f.DescriptionEN, "description_ru": &f.DescriptionRU} {
		ptr := f.rich(k)
		if *ptr == nil {
			continue
		}
		value, err := (*ptr).plain()
		if err != nil {
			return err
		}
		*t = value
		if value == "" {
			*ptr = nil
		}
	}
	return nil
}
func (f *Fields) retainRich(old Fields) {
	for k, same := range map[string]bool{"description": f.Description == old.Description, "description_en": f.DescriptionEN == old.DescriptionEN, "description_ru": f.DescriptionRU == old.DescriptionRU} {
		if same && *f.rich(k) == nil {
			*f.rich(k) = *old.rich(k)
		}
	}
}
func paragraphs(text string) *RichDocument {
	if text == "" {
		return nil
	}
	doc := &RichDocument{Type: "doc"}
	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		b := RichNode{Type: "paragraph"}
		if line != "" {
			b.Content = []RichNode{{Type: "text", Text: line}}
		}
		doc.Content = append(doc.Content, b)
	}
	return doc
}

func reformat(old, next, target *RichDocument) *RichDocument {
	a, e := old.blocks()
	b, f := next.blocks()
	c, g := target.blocks()
	if e != nil || f != nil || g != nil || len(a) != len(b) || len(b) != len(c) {
		return nil
	}
	out := next.clone()
	dst, _ := out.blocks()
	for i := range a {
		if !reflect.DeepEqual(a[i].Content, b[i].Content) {
			return nil
		}
		dst[i].Content = c[i].Content
	}
	return out
}
