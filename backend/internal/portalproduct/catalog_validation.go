package portalproduct

import (
	"regexp"
	"strings"
)

// Only accept a Latin brand when the corresponding name occurs in the source.
var brands = glossaryTerms(true)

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

func brandAlias(value, alias string) bool {
	return alias != "" && strings.Contains(strings.ToLower(value), strings.ToLower(alias))
}

func brandIssue(key, source, value string) bool {
	ru := strings.HasSuffix(key, "_ru")
	for _, b := range brands {
		if !brandSource(source, b.chinese) || hasBrand(value, b.english) {
			continue
		}
		allowed := false
		for _, alias := range b.ruAliases {
			if brandAlias(value, alias) {
				allowed = true
				break
			}
		}
		if !allowed && ru && brandAlias(value, b.russian) {
			allowed = true
		}
		if !allowed {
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
var unitSpace = regexp.MustCompile(`([0-9])[ \t]+(мм|кг|В|Ач|кВт|Гц|т|mm|kg|Ah|kW|Hz|V|T|t)([^a-zA-Zа-яА-ЯёЁ]|$)`)
var unitToken = regexp.MustCompile("[0-9]+(?:[.][0-9]+)?[а-яА-ЯёЁa-zA-Z]+|[(][а-яА-ЯёЁa-zA-Z]+[)]")
var units = map[string]string{"t": "T", "мм": "mm", "кг": "kg", "В": "V", "Ач": "Ah", "кВт": "kW", "Гц": "Hz", "т": "T", "AH": "Ah", "MM": "mm", "KW": "kW", "KG": "kg"}

// canonicalUnits 在已小写、已过 normalizedSpecs 的文本上补做俄文单位的归一。
// 只在数字上下文里替换，避免把 начальная 里的 «ач» 之类的词内片段当成单位。
var (
	unitTH    = regexp.MustCompile(`([0-9]) ?(?:т|t)/ч`)
	unitTHour = regexp.MustCompile(`([0-9]) ?т/час`)
	unitRPM   = regexp.MustCompile(`([0-9]) ?об\.? ?/ ?мин`)
	unitRPMEn = regexp.MustCompile(`([0-9]) ?r ?/ ?min`)
	unitTon   = regexp.MustCompile(`([0-9])[- ]?тонн[а-яё]*`)
	unitTonEn = regexp.MustCompile(`([0-9])[- ]?ton(?:ne)?s?`)
	unitMPa   = regexp.MustCompile(`([0-9]) ?мпа`)
	unitM3    = regexp.MustCompile(`([0-9]) ?[мm]³`)
	unitM2    = regexp.MustCompile(`([0-9]) ?[мm]²`)
	unitM3Min = regexp.MustCompile(`([0-9]) ?[мm]3 ?/ ?мин`)
	unitMetre = regexp.MustCompile(`([0-9]) ?м([^а-яёa-z]|$)`)
	unitSm    = regexp.MustCompile(`([0-9]) ?см([^а-яёa-z]|$)`)
	unitKva   = regexp.MustCompile(`([0-9]) ?ква`)
	unitHorse = regexp.MustCompile(`([0-9]) ?л\.? ?с\.`)
)

func canonicalUnits(s string) string {
	s = unitTH.ReplaceAllString(s, "${1}t/h")
	s = unitTHour.ReplaceAllString(s, "${1}t/h")
	s = unitRPM.ReplaceAllString(s, "${1}rpm")
	s = unitRPMEn.ReplaceAllString(s, "${1}rpm")
	s = unitTon.ReplaceAllString(s, "${1}t")
	s = unitTonEn.ReplaceAllString(s, "${1}t")
	s = unitMPa.ReplaceAllString(s, "${1}mpa")
	s = unitM3Min.ReplaceAllString(s, "${1}m3/min")
	s = unitM3.ReplaceAllString(s, "${1}m3")
	s = unitM2.ReplaceAllString(s, "${1}m2")
	s = unitMetre.ReplaceAllString(s, "${1}m${2}")
	s = unitSm.ReplaceAllString(s, "${1}cm${2}")
	s = unitKva.ReplaceAllString(s, "${1}kva")
	s = unitHorse.ReplaceAllString(s, "${1}hp")
	return s
}

// chineseUnits 把中文单位先换成拉丁写法，避免「3.8吨 → 3.8 t」时单位粘在型号后被判参数不符。
var chineseUnits = strings.NewReplacer(
	"千瓦时", "kwh",
	"毫安时", "mah",
	"毫米", "mm",
	"厘米", "cm",
	"千克", "kg",
	"公斤", "kg",
	"千瓦", "kw",
	"赫兹", "hz",
	"安时", "ah",
	"吨", "t",
	"伏", "v",
	"米", "m",
)

func compareSpecs(s string) string {
	s = chineseUnits.Replace(s)
	return canonicalUnits(strings.ToLower(normalizedSpecs(s)))
}

// comparableSpecs 是数字/型号比对的规范形：中文单位换拉丁、小写、单位归一、去掉空白。
func comparableSpecs(s string) string {
	return strings.Join(strings.Fields(compareSpecs(s)), "")
}

// spacedSpecs 与 comparableSpecs 同源但保留词边界：型号包含判断用它，
// 避免去空白把相邻的「1408」和「HT80D」粘成一个误判的边界。
func spacedSpecs(s string) string {
	return strings.Join(strings.Fields(compareSpecs(s)), " ")
}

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
