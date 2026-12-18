package portalproduct

import (
	"regexp"
	"strings"
)

// Only accept a Latin brand when the corresponding name occurs in the source.
var brands = []catalogTerm{
	{"杭州叉车", "Hangcha", "Hangcha"}, {"龙工", "Lonking", "Lonking"},
	{"中力", "EP Equipment", "EP Equipment"}, {"诺力", "Noblelift", "Noblelift"},
	{"永恒力", "Jungheinrich", "Jungheinrich"}, {"台励福", "Tailift", "Tailift"},
	{"力至优", "Nichiyu", "Nichiyu"}, {"柳工", "LiuGong", "LiuGong"},
	{"三菱", "Mitsubishi", "Mitsubishi"}, {"西林", "Xilin", "Xilin"},
	{"合力", "HELI", "HELI"}, {"杭叉", "Hangcha", "Hangcha"},
}

var epName = regexp.MustCompile(`(?i)\bEP Equipment\b`)
var brandWords = regexp.MustCompile(`(?i)\bEP(?: Equipment)?\b|[a-z]+`)

func brandSource(s, b string) bool {
	if b == "中力" && strings.Contains(s, "集中力") {
		s = strings.ReplaceAll(s, "集中力", "")
	}
	return strings.Contains(s, b)
}

func hasBrand(value, name string) bool {
	for _, word := range brandWords.FindAllString(value, -1) {
		if strings.EqualFold(word, name) || name == "EP Equipment" && strings.EqualFold(word, "EP") {
			return true
		}
	}
	return false
}

func brandIssue(source, value string) bool {
	for _, b := range brands {
		if brandSource(source, b.chinese) && !hasBrand(value, b.english) {
			return true
		}
	}
	return false
}

func translatedBrands(source string) string {
	for _, b := range brands {
		if brandSource(source, b.chinese) {
			source = strings.ReplaceAll(source, b.chinese, b.english)
		}
	}
	return source
}

var decimalComma = regexp.MustCompile("([0-9]),([0-9])")
var tons = regexp.MustCompile(`([0-9])[ \t]*吨`)
var unitSpace = regexp.MustCompile(`([0-9])[ \t]+(мм|кг|В|Ач|кВт|Гц|т|mm|kg|Ah|kW|Hz|V|T|t)([^a-zA-Zа-яА-ЯёЁ]|$)`)
var unitToken = regexp.MustCompile("[0-9]+(?:[.][0-9]+)?[а-яА-ЯёЁa-zA-Z]+|[(][а-яА-ЯёЁa-zA-Z]+[)]")
var units = map[string]string{"t": "T", "мм": "mm", "кг": "kg", "В": "V", "Ач": "Ah", "кВт": "kW", "Гц": "Hz", "т": "T", "AH": "Ah", "MM": "mm", "KW": "kW", "KG": "kg"}

func normalizedSpecs(s string) string {
	s = decimalComma.ReplaceAllString(s, "$1.$2")

	s = unitSpace.ReplaceAllString(s, "$1$2$3")
	return unitToken.ReplaceAllStringFunc(s, func(token string) string {
		suffix := strings.TrimRight(strings.TrimLeft(token, "0123456789.("), ")")
		if unit, ok := units[suffix]; ok {
			return strings.Replace(token, suffix, unit, 1)
		}
		return token
	})
}

func duplicateModel(d Fields, key, value string) bool {
	if !strings.HasPrefix(key, "model_") || d.Model == d.NameZH || value == "" {
		return false
	}
	name := d.NameEN
	if key == "model_ru" {
		name = d.NameRU
	}
	return strings.EqualFold(strings.TrimSpace(name), strings.TrimSpace(value))
}
