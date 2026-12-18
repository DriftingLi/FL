package portalproduct

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestRichParagraphBoundaries(t *testing.T) {
	doc := paragraphs("技术参数\n适用于龙工 490B")
	doc.Content[0].Type = "heading"
	doc.Content[0].Attrs = map[string]int{"level": 3}
	doc.Content[1].Content[0].Marks = []RichMark{{Type: "bold"}}
	for _, tc := range []struct{ lang, heading, body string }{
		{"en", "Specifications", "Suitable for Lonking "},
		{"ru", "Характеристики", "Подходит для Lonking "},
	} {
		model := translationFake(func() (string, error) {
			data, _ := json.Marshal(map[string]string{"description_" + tc.lang: "⟦p0⟧" + tc.heading + "\r\n⟦p1⟧⟦B⟧" + strings.ReplaceAll(tc.body, "Lonking", "⟦G0⟧") + "⟦T1⟧⟦/B⟧"})
			return string(data), nil
		})
		text, translated, err := TranslateBlock(t.Context(), model, tc.lang, "", "技术参数\n适用于龙工 490B", doc)
		if err != nil || text != tc.heading+"\n"+tc.body+"490B" || translated.Content[0].Type != "heading" || len(translated.Content[1].Content[0].Marks) != 1 {
			t.Errorf("%s: %q %v", tc.lang, text, err)
		}
	}
	for _, bad := range []string{"⟦p0⟧ \n⟦p1⟧⟦B⟧Power ⟦T1⟧⟦/B⟧", "⟦p0⟧Power⟦p1⟧⟦B⟧Power⟦/B⟧", "⟦p0⟧Power⟦p1⟧⟦B⟧Power ⟦T1⟧"} {
		if got, _ := decodeRich(doc, bad); got != nil {
			t.Fatal("accepted malformed translation", bad)
		}
	}
}

func TestLongRichKeepsInlineContext(t *testing.T) {
	doc := paragraphs("适用于龙工\n" + strings.Repeat("设备", 299))
	doc.Content[0].Content = []RichNode{{Type: "text", Text: "适用于"}, {Type: "text", Text: "龙工", Marks: []RichMark{{Type: "bold"}}}}
	source, _ := doc.plain()
	calls := 0
	model := translationFake(func() (string, error) {
		calls++
		if calls == 1 {
			return `{"description_ru":"⟦p0⟧Подходит для ⟦B⟧⟦G0⟧⟦/B⟧"}`, nil
		}
		return `{"description_ru":"⟦p0⟧Оборудование"}`, nil
	})
	text, out, err := TranslateBlock(t.Context(), model, "ru", "", source, doc)
	if err != nil || calls != 2 || text != "Подходит для Lonking\nОборудование" || len(out.Content[0].Content[1].Marks) != 1 {
		t.Fatalf("%q %d %v", text, calls, err)
	}
}
func TestRichLiteralMarkersRoundTrip(t *testing.T) {
	const source = "说明⟦B⟧重点⟦/B⟧、⟦p1⟧与⟦T1⟧结束"
	doc := paragraphs(source)
	got, text := decodeRich(doc, richSource(doc))
	if got == nil || text != source {
		t.Fatalf("literal marker text was lost: %v %q", got != nil, text)
	}
	for _, node := range got.Content[0].Content {
		if len(node.Marks) != 0 {
			t.Fatal("literal bold markers became formatting", node)
		}
	}
	if !strings.Contains(richSource(doc), "⟦L⟧B⟦R⟧") {
		t.Fatal("literal marker was not escaped")
	}
}

func TestRichModelLineBreaks(t *testing.T) {
	doc := &RichDocument{Type: "doc", Content: []RichNode{{Type: "paragraph", Content: []RichNode{
		{Type: "text", Text: "电机"}, {Type: "hardBreak"}, {Type: "text", Text: "强力", Marks: []RichMark{{Type: "bold"}}},
	}}}}
	got, text := decodeRich(doc, "⟦p0⟧\nMotor\n⟦br⟧\n⟦B⟧\nPowerful⟦/B⟧")
	if got == nil || strings.Join(strings.Fields(text), " ") != "Motor Powerful" {
		t.Fatalf("newline noise broke a valid translation: %v %q", got != nil, text)
	}
	nodes := got.Content[0].Content
	if len(nodes) != 3 || nodes[1].Type != "hardBreak" || len(nodes[2].Marks) != 1 {
		t.Fatalf("inline structure lost: %+v", nodes)
	}
	if got, text := decodeRich(paragraphs("电动叉车 80V"), "⟦p0⟧Electric forklifts\n⟦T1⟧"); got == nil || text != "Electric forklifts 80V" {
		t.Fatalf("line break next to a parameter was not folded: %v %q", got != nil, text)
	}
	if got, text := decodeRich(paragraphs("电动叉车"), "⟦p0⟧Electric\nforklift"); got == nil || text != "Electric forklift" {
		t.Fatalf("wrapped sentence was not folded: %v %q", got != nil, text)
	}
}

func TestRichFormatIssueRequeued(t *testing.T) {
	doc := paragraphs("电动叉车 80V")
	draft := Fields{Description: "电动叉车 80V", Rich: doc, DescriptionEN: "Electric forklift 80V", DescriptionRU: "Электропогрузчик 80V"}
	generated := map[string]bool{"description_en": true, "description_ru": true}
	issues := translationIssues(draft, generated, nil)
	for _, issue := range issues {
		if issue.Reason != "format" || issue.Manual {
			t.Fatalf("expected a generated format issue, got %+v", issue)
		}
	}
	if len(issues) != 2 {
		t.Fatalf("expected format issues for both target languages: %+v", issues)
	}
	job := translationJob{TranslationStatus: TranslationStatus{Status: translationRunning}, Generated: generated,
		Targets: map[string]bool{"description_en": true, "description_ru": true}}
	input := job.input(draft)
	if input["description_en"] != richSource(doc) || input["description_ru"] != richSource(doc) {
		t.Fatalf("rich format issue was not sent back to translation: %v", input)
	}
	draft.RichEN, _ = decodeRich(doc, "⟦p0⟧Electric forklift ⟦T1⟧")
	draft.RichRU, _ = decodeRich(doc, "⟦p0⟧Электропогрузчик ⟦T1⟧")
	if draft.RichEN == nil || draft.RichRU == nil {
		t.Fatal("test setup did not decode rich targets")
	}
	if issues := translationIssues(draft, generated, nil); len(issues) != 0 {
		t.Fatalf("valid rich translations still flagged: %+v", issues)
	}
	if input := job.input(draft); len(input) != 0 {
		t.Fatalf("valid rich translations still queued for translation: %v", input)
	}
}

func TestLongParagraphKeepsMarks(t *testing.T) {
	text := strings.Repeat("电", 700)
	doc := &RichDocument{Type: "doc", Content: []RichNode{{Type: "paragraph", Content: []RichNode{{Type: "text", Text: text, Marks: []RichMark{{Type: "bold"}}}}}}}
	calls := 0
	model := translationFake(func() (string, error) {
		calls++
		return `{"description_en":"⟦p0⟧⟦B⟧Powerful⟦/B⟧"}`, nil
	})
	value, out, err := TranslateBlock(t.Context(), model, "en", "", text, doc)
	if err != nil || calls != 2 || value != "Powerful Powerful" || out == nil || len(out.Content[0].Content) != 3 {
		t.Fatalf("%q %d %v", value, calls, err)
	}
	if len(out.Content[0].Content[0].Marks) != 1 || len(out.Content[0].Content[2].Marks) != 1 {
		t.Fatalf("bold mark was lost at the split: %+v", out.Content[0].Content)
	}
}
