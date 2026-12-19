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

// 编辑器里的空段落（连按回车、末尾空行、只含换行的段落）没有可译内容：不发给模型，解码后按原文补回。
func TestRichEmptyBlocksNotMarked(t *testing.T) {
	doc := &RichDocument{Type: "doc", Content: []RichNode{
		{Type: "paragraph"},
		{Type: "heading", Attrs: map[string]int{"level": 3}, Content: []RichNode{{Type: "text", Text: "特点"}}},
		{Type: "paragraph", Content: []RichNode{{Type: "hardBreak"}}},
		{Type: "bulletList", Content: []RichNode{{Type: "listItem", Content: []RichNode{{Type: "paragraph", Content: []RichNode{{Type: "text", Text: "动力80V"}}}}}}},
		{Type: "paragraph", Content: []RichNode{{Type: "text", Text: " "}}},
	}}
	if source := richSource(doc); source != "⟦p0⟧特点⟦p1⟧动力⟦T1⟧" {
		t.Fatalf("empty blocks were marked: %q", source)
	}
	got, text := decodeRich(doc, "⟦p0⟧Features\n⟦p1⟧Power ⟦T1⟧")
	if got == nil || text != "Features\n\n\nPower 80V" {
		t.Fatalf("%v %q", got != nil, text)
	}
	blocks, _ := got.blocks()
	if len(blocks) != 5 || len(blocks[0].Content) != 0 || blocks[1].Type != "heading" || blocks[1].Content[0].Text != "Features" ||
		blocks[2].Content[0].Type != "hardBreak" || got.Content[3].Type != "bulletList" || blocks[4].Content[0].Text != " " {
		t.Fatalf("empty blocks were not restored: %+v", got.Content)
	}
	for _, bad := range []string{
		"⟦p0⟧⟦p1⟧Power ⟦T1⟧",
		"⟦p0⟧Features⟦p1⟧Power ⟦T1⟧⟦p2⟧",
		"⟦p0⟧Features Power ⟦T1⟧",
	} {
		if got, _ := decodeRich(doc, bad); got != nil {
			t.Fatal("accepted malformed translation", bad)
		}
	}
}

func TestRichEmptyParagraphSurvivesTranslation(t *testing.T) {
	draft := Fields{Description: "杭叉叉车\n\n动力80V"}
	draft.Rich = paragraphs(draft.Description)
	input := map[string]string{"description_en": richSource(draft.Rich)}
	if input["description_en"] != "⟦p0⟧杭叉叉车⟦p1⟧动力⟦T1⟧" {
		t.Fatalf("empty paragraph was sent to the model: %v", input)
	}
	out, err := translateFields(t.Context(), translationFake(func() (string, error) {
		return `{"description_en":"⟦p0⟧⟦G0⟧ forklift\n⟦p1⟧Power ⟦T1⟧"}`, nil
	}), input, draft, nil, map[string]string{})
	job := translationJob{Generated: map[string]bool{}}
	if err != nil || !job.mergeTranslations(&draft, input, out) || draft.DescriptionEN != "Hangcha forklift\n\nPower 80V" {
		t.Fatalf("%v %q %+v", err, draft.DescriptionEN, out)
	}
	if len(draft.RichEN.Content) != 3 || len(draft.RichEN.Content[1].Content) != 0 {
		t.Fatalf("empty paragraph was not restored in the translation: %+v", draft.RichEN.Content)
	}
}

// 同一份回答走富文本路径和纯文本路径要报同一个原因，重试提示才指得到真正的问题。
func TestRichTranslationReportsRealReasons(t *testing.T) {
	for _, tc := range []struct{ name, zh, en, want string }{
		{"parameters", "三节门架，整机质保五年", "3-stage mast, 5-year warranty", "parameters"},
		{"length", strings.Repeat("采用优质钢材，结构坚固耐用。", 60), strings.Repeat("word ", 480), "length"},
	} {
		draft := Fields{Description: tc.zh, Rich: paragraphs(tc.zh)}
		problems := map[string]string{}
		_, _ = translateFields(t.Context(), translationFake(func() (string, error) {
			return `{"description_en":"⟦p0⟧` + tc.en + `"}`, nil
		}), map[string]string{"description_en": richSource(draft.Rich)}, draft, nil, problems)
		if problems["description_en"] != tc.want {
			t.Fatalf("%s: got %q, want %q", tc.name, problems["description_en"], tc.want)
		}
	}
}

// decodeRich 不再查数字和长度，落库前这道门自己查。
func TestMergeStillRejectsBadNumbersAndLength(t *testing.T) {
	for _, tc := range []struct{ zh, en, violation string }{
		{"质保五年", "5-year warranty", "numbers"},
		{"质保一年", strings.Repeat("word ", 480), "length"},
	} {
		draft := Fields{Description: tc.zh, Rich: paragraphs(tc.zh)}
		input := map[string]string{"description_en": richSource(draft.Rich)}
		job := translationJob{Generated: map[string]bool{}}
		if job.mergeTranslations(&draft, input, map[string]string{"description_en": "⟦p0⟧" + tc.en}) || draft.DescriptionEN != "" {
			t.Fatalf("merged a translation failing on %s", tc.violation)
		}
	}
}

// 译文正确但把品牌占位符展开：报占位符而不是排版，重试提示才指向真正的问题。
func TestExpandedPlaceholderReportsPlaceholder(t *testing.T) {
	draft := Fields{Description: "杭叉A30", Rich: paragraphs("杭叉A30")}
	problems := map[string]string{}
	_, _ = translateFields(t.Context(), translationFake(func() (string, error) {
		return `{"description_en":"⟦p0⟧Hangcha ⟦T1⟧"}`, nil
	}), map[string]string{"description_en": richSource(draft.Rich)}, draft, nil, problems)
	if problems["description_en"] != "placeholder" {
		t.Fatalf("got %v", problems)
	}
	if hint := translationPrompt("en", map[string]string{"description_en": "⟦p0⟧x"}, problems); !strings.Contains(hint, "⟦G…⟧ 必须逐个原样保留") {
		t.Fatalf("retry hint does not name the placeholder: %q", hint)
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
