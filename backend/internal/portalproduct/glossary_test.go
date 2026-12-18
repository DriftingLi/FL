package portalproduct

import (
	"forklift-training/internal/portalglossary"
	"strings"
	"testing"
)

func TestGlossaryEntriesAndHints(t *testing.T) {
	for _, e := range portalglossary.Entries() {
		if e.Strategy == "hint" {
			continue
		}
		for _, lang := range []string{"en", "ru"} {
			if issue := checkTranslation("name_"+lang, e.ZH, e.Target(lang), 160); issue != "" {
				t.Errorf("%s %s %s", e.ZH, e.Target(lang), issue)
			}
		}
	}
	prompt := translationPrompt("ru", map[string]string{"name_ru": "转向后桥总成"}, nil)
	if !strings.Contains(prompt, "转向后桥总成 →") || strings.Contains(prompt, "发动机 →") {
		t.Fatal(prompt)
	}
	for _, lang := range []string{"en", "ru"} {
		text, _, err := TranslateBlock(t.Context(), nil, lang, "", "适用于中力", nil)
		if err != nil || !strings.Contains(text, "EP Equipment") {
			t.Fatal(text, err)
		}
	}
}
