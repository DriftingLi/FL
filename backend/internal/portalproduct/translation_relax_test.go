package portalproduct

import "testing"

// 线上 120 条译文异常里曾反复误报的几类：单位被译成目标语言、品牌西里尔/拉丁转写、
// 大写专名混排、中文单位与数量粘连。这里钉住它们不再报错。
func TestTranslationRelaxedFalsePositives(t *testing.T) {
	for _, tc := range []struct {
		key, source, value string
	}{
		{"description_en", "台时产量：205-685t/h\n电机功率：160kw\n给料粒度：≤820mm\n更多详细参数可咨询客服", "Station hourly output: 205-685 t/h\n\nMotor power: 160 kW\n\nFeed size: ≤820 mm\n\nFor more detailed parameters, you can contact customer service"},
		{"description_ru", "台时产量：205-685t/h\n电机功率：160kw\n给料粒度：≤820mm\n更多详细参数可咨询客服", "Ежесуточная производительность: 205-685 т/ч\n\nМощность двигателя: 160 кВт\n\nРазмер подачи: ≤820 мм\n\nДля получения более подробной информации можно обратиться в службу поддержки"},
		{"name_ru", "林德手动叉车", "Ручная гидравлическая тележка Линде"},
		{"name_ru", "中力驱动轮", "Ведущее колесо Zhongli"},
		{"name_ru", "合力3吨挡货架", "Хели 3-тонная защитная решётка груза"},
		{"description_ru", "适用于台励福合力杭州龙工中力柳工江淮吉鑫祥", "Подходит для Tailift, Heli, Hangcha, Lonking, EP, LiuGong, JAC, Jixinxiang"},
		{"description_ru", "诺力DF1.68或2吨845(550款)拉杆含接头", "Noblelift DF1.68 или 2 т 845 (версия 550) тяга с соединителем"},
		{"description_ru", "适用于杭叉诺力西林24V8N.M通用", "Совместим с Hangcha, Noblelift, Xilin 24V 8N.M универсальный"},
		{"description_ru", "适用于杭叉雷翼CBD-15WS叉车", "Подходит для вилочного погрузчика Hangcha Leiwing CBD-15WS"},
		{"model_ru", "新柴490B", "Xinchai 490B"},
		{"name_en", "5吨级重载装载机", "5-tonne Heavy-duty Loader"},
		{"name_en", "合力3吨挡货架", "Heli 3-ton load backrest"},
		{"model_en", "合力3吨加厚6mm后轮钢圈", "Heli 3-ton thickened 6mm rear wheel steel rim"},
		{"name_ru", "5吨级重载装载机", "Тяжёлый погрузчик класса 5T"},
		{"model_ru", "1408系列HT80D", "Серия 1408 HT80D"},
		{"description_ru", "适用于林德叉车115R 14R 16R20前移式叉车17.5cm(送半圆键)", "Подходит для ричтрака Linde 115R 14R 16R20 17.5cm (полукруглая шпонка в комплекте)"},
		{"description_ru", "适用于大众VW068121039G 林德叉车 H18H20 350", "Подходит для Volkswagen VW068121039G Linde вилочный погрузчик H18H20 350"},
	} {
		limit := 2000
		if len(tc.key) > 4 && tc.key[:4] == "name" {
			limit = 160
		}
		if tc.key[0] == 'm' {
			limit = 100
		}
		if got := checkTranslation(tc.key, tc.source, tc.value, limit); got != "" {
			t.Errorf("%s → %s: still flagged %s", tc.source, tc.value, got)
		}
	}
}

// 去误报不能把真错放过：换错单位、换错品牌或丢数量仍是参数/品牌错误。
func TestTranslationStillCatchesRealErrors(t *testing.T) {
	for _, tc := range []struct{ key, source, value, want string }{
		{"description_ru", "电池80V", "Батарея 80А", "parameters"},
		{"model_ru", "适用于新昌490B", "Подходит для Синьчай 490B", "brand"},
		{"name_ru", "5吨级重载装载机", "Погрузчик повышенной грузоподъёмности", "parameters"},
		{"model_ru", "合力/龙工4-5T", "合力/龙工4-5T", "chinese"},
	} {
		if got := checkTranslation(tc.key, tc.source, tc.value, 2000); got != tc.want {
			t.Errorf("%s → %s: got %s, want %s", tc.source, tc.value, got, tc.want)
		}
	}
}

func TestRichMismatchIgnoresEmptyParagraphs(t *testing.T) {
	src := paragraphs("第一段\n第二段")
	dst := paragraphs("Первая\nВторая")
	if len(dst.Content) != 2 {
		t.Fatal(len(dst.Content))
	}
	dst.Content = append(dst.Content[:1], append([]RichNode{{Type: "paragraph"}}, dst.Content[1:]...)...)
	d := Fields{Description: "第一段\n第二段", Rich: src, DescriptionEN: "Первая\nВторая", RichEN: dst}
	if richMismatch(d, "description_en") {
		t.Fatal("插入的空白段落不应算排版异常")
	}
	// 真的段落结构变化仍然报错。
	broken := paragraphs("Первая")
	d.RichEN = broken
	if !richMismatch(d, "description_en") {
		t.Fatal("缺少段落的译文仍应报排版异常")
	}
}

func TestRichMismatchTreatsHardBreakAsParagraphBreak(t *testing.T) {
	src := paragraphs("第一段\n第二段")
	dst := &RichDocument{Type: "doc", Content: []RichNode{{
		Type: "paragraph",
		Content: []RichNode{
			{Type: "text", Text: "Первая"},
			{Type: "hardBreak"},
			{Type: "hardBreak"},
			{Type: "text", Text: "Вторая"},
		},
	}}}
	d := Fields{Description: "第一段\n第二段", Rich: src, DescriptionEN: "Первая\nВторая", RichEN: dst}
	if richMismatch(d, "description_en") {
		t.Fatal("hardBreak 分行的老译文应与多段原文等价")
	}
}
