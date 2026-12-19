package portalproduct

import "testing"

func TestCatalogPhrases(t *testing.T) {
	for _, tc := range []struct{ key, source string }{
		{"model", "合力/龙工4-5T"}, {"model", "杭州叉车A30国二"}, {"model", "12伏48伏力"},
		{"model", "二代新款"}, {"description", "适用于中力"}, {"name", "中力全电动堆高车"},
		{"model", "杭叉HB/A电/J电 3T 右/M300/ZSM450"}, {"description", "适用于杭叉HB/A电/J电 3T 右/M300/ZSM450"},
	} {
		for _, lang := range []string{"en", "ru"} {
			key := tc.key + "_" + lang
			out, err := translateFields(t.Context(), translationFake(func() (string, error) { t.Errorf("unexpected fallback: %s %s", tc.source, key); return "{}", nil }), map[string]string{key: tc.source}, Fields{}, nil, map[string]string{})
			if err != nil || out[key] == "" {
				t.Errorf("%s %s: %v; phrase %s, issue %s", tc.source, key, err, catalogPhrase(key, tc.source, lang), checkTranslation(key, tc.source, catalogPhrase(key, tc.source, lang), 2000))
			}
		}
	}
	if checkTranslation("model_ru", "12伏48伏力", "12V 24V", 100) == "" || checkTranslation("model_ru", "12伏48伏动力", "12V 48V", 100) == "" {
		t.Fatal("voltage rule too broad")
	}
}

func TestRetryPlainDescriptionWithProtectedLines(t *testing.T) {
	source := "中力站驾式堆高车\n型号：ESR153\n更多详细参数可咨询客服"
	fields := map[string]string{"description_ru": source}
	prev := map[string]string{"description_ru": "chinese"}
	model := translationFake(func() (string, error) {
		return "{\"description_ru\":\"⟦p0⟧Штабелёр ⟦G0⟧⟦p1⟧Модель: ⟦T1⟧⟦p2⟧Обратитесь за подробностями\"}", nil
	})
	out, err := translateFields(t.Context(), model, fields, Fields{Description: source}, prev, map[string]string{})
	if err != nil || out["description_ru"] != "Штабелёр EP Equipment\nМодель: ESR153\nОбратитесь за подробностями" {
		t.Fatal(err, out)
	}
}
