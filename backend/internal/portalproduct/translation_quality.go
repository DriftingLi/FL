package portalproduct

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

type catalogTerm struct{ chinese, english, russian string }

var catalogTerms = append([]catalogTerm{
	{"新昌", "Xinchang", "Синьчан"}, {"新柴", "Xinchai", "Синьчай"},
	{"宝骊", "Baoli", "Baoli"}, {"比亚迪", "BYD", "BYD"},
	{"林德", "Linde", "Linde"}, {"丰田", "Toyota", "Toyota"}, {"小松", "Komatsu", "Komatsu"},
	{"洋马", "Yanmar", "Yanmar"}, {"道依茨", "Deutz", "Deutz"},
	{"系列", "series", "серия"}, {"锂电叉车", "lithium battery forklift", "погрузчик с литиевой батареей"}, {"锂电池", "lithium battery", "литиевая батарея"},
	{"适用于", "Suitable for", "Подходит для"}, {"电动叉车", "electric forklift", "электропогрузчик"},
	{"叉车", "forklift", "вилочный погрузчик"}, {"门架", "mast", "мачта"}, {"侧移器", "side shifter", "каретка бокового смещения"},
	{"三支点", "three-wheel", "трёхопорный"}, {"四支点", "four-wheel", "четырёхопорный"},
	{"三轮", "three-wheel", "трёхколёсный"}, {"四轮", "four-wheel", "четырёхколёсный"},
}, brands...)

var latinWord = regexp.MustCompile(`[a-zA-Z]+`)
var mixedCode = regexp.MustCompile(`[A-Za-z0-9]+(?:[-./][A-Za-z0-9]+)*`)
var digit = regexp.MustCompile(`[0-9]`)
var pinYin = regexp.MustCompile(`(?i)\b(?:xin\s*chang|xin\s*chai|shi\s*yong\s*yu|cha\s*che|dian\s*dong|ping\s*heng|bi\s*ya\s*di)\b`)
var englishDescription = regexp.MustCompile(`(?i)\b(?:forklifts?|electric|suitable|compatible|diesel|battery|hydraulic|capacity|warehouse|truck|loader|spare|parts|lifting|stacker|wheel|drive|engine|heavy|duty|powerful)\b`)
var wheelNumber = regexp.MustCompile(`(?i)\b([34])(?:[ -]?(?:wheel|point|опорн|кол[её]с|х[- ]?(?:опорн|кол[её]с)))`)

func numberMatch(source, value string) bool {
	want := translationNumbers(source)
	if slices.Equal(want, translationNumbers(value)) {
		return true
	}
	for _, m := range wheelNumber.FindAllStringSubmatch(value, -1) {
		word := map[string]string{"3": "三", "4": "四"}[m[1]]
		if strings.Contains(source, word+"支点") || strings.Contains(source, word+"轮") {
			source = strings.Replace(source, word+"支点", m[1]+"支点", 1)
			source = strings.Replace(source, word+"轮", m[1]+"轮", 1)
		}
	}
	return slices.Equal(translationNumbers(source), translationNumbers(value))
}

func lostCode(source, value string) bool {
	actual := mixedCode.FindAllString(value, -1)
	// A translated direction can adjoin the model, e.g. 右/M300 → Right/M300.
	for _, token := range actual {
		prefix, suffix, ok := strings.Cut(token, "/")
		if ok && !digit.MatchString(prefix) && strings.Contains(source, "/"+suffix) {
			actual = append(actual, suffix)
		}
	}
	for _, code := range mixedCode.FindAllString(source, -1) {
		if digit.MatchString(code) && latinLetter.MatchString(code) && !slices.Contains(actual, code) {
			return true
		}
	}
	return false
}

func russianIssue(key, source, value string) string {
	if !strings.HasSuffix(key, "_ru") {
		return ""
	}
	if pinYin.MatchString(value) && !pinYin.MatchString(source) {
		return "pinyin"
	}
	if englishDescription.MatchString(value) {
		if !russianLetter.MatchString(value) {
			return "language"
		}
		return "mixed"
	}
	if strings.Contains(source, "新昌") && !strings.Contains(strings.ToLower(value), "синьчан") || strings.Contains(source, "新柴") && !strings.Contains(strings.ToLower(value), "синьчай") {
		return "brand"
	}
	if !containsHan(source) && !latinLetter.MatchString(source) && !latinLetter.MatchString(value) {
		return ""
	}
	if strings.HasPrefix(key, "model_") && neutralModel(source, value) {
		return ""
	}
	for _, term := range catalogTerms {
		if source == term.chinese && strings.EqualFold(value, term.russian) {
			return ""
		}
	}
	if containsHan(source) && !russianLetter.MatchString(value) {
		return "language"
	}
	if strings.Contains(source, "中力") && hasBrand(value, "EP Equipment") {
		value = epName.ReplaceAllString(value, "")
	}
	original := latinWord.FindAllString(source, -1)
	for _, word := range latinWord.FindAllString(value, -1) {
		if len(word) < 3 || slices.Contains(original, word) {
			continue
		}
		allowed := false
		for _, term := range catalogTerms {
			if strings.EqualFold(term.russian, word) && strings.Contains(source, term.chinese) {
				allowed = true
				break
			}
		}
		if allowed {
			continue
		}
		switch strings.ToLower(word) {
		case "rpm", "kwh", "mah", "mm", "kw", "khz", "kg", "led", "usb", "lpg", "ac", "dc", "ah", "can", "abs":
			continue
		}
		if strings.ToUpper(word) == word && len(word) <= 5 {
			continue
		}
		return "mixed"
	}
	return ""
}

func checkTranslation(key, source, value string, limit int) string {
	spec, actual := normalizedSpecs(source), normalizedSpecs(value)
	if strings.Contains(spec, "吨") {
		spec = tons.ReplaceAllStringFunc(spec, func(token string) string {
			normalized := tons.ReplaceAllString(token, "${1}T")
			if strings.Contains(actual, normalized) {
				return normalized
			}
			return token
		})
	}
	switch {
	case value == "":
		return "missing"
	case containsHan(value):
		return "chinese"
	case utf8.RuneCountInString(value) > limit:
		return "length"
	case !numberMatch(source, value) || lostCode(spec, actual) || missingTechnical(spec, actual):
		return "parameters"
	}
	if issue := russianIssue(key, source, value); issue != "" {
		return issue
	}
	if brandIssue(source, value) {
		return "brand"
	}
	if wrongLanguage(key, source, value) {
		return "language"
	}
	return ""
}

var translationHints = map[string]string{
	"duplicate":  "型号与名称重复，请只翻译型号字段",
	"missing":    "返回此字段的非空译文，不能漏掉键",
	"chinese":    "译文仍有汉字，逐词翻译所有中文描述，输出不得有任何汉字，特别检查系列、支点、锂电叉车等词",
	"language":   "目标语言不对，严格按指定语言翻译",
	"brand":      "按照术语表保留品牌，中文品牌缺失或混淆，新昌必须为 Синьчан，新柴必须为 Синьчай",
	"mixed":      "俄文混入英文或拼音，描述性词语须全部使用俄语",
	"pinyin":     "禁止拼音，新昌写作 Синьчан，新柴写作 Синьчай",
	"length":     "译文过长，请精简措辞并保留所有技术参数",
	"parameters": "数字、型号或单位发生变化，原文中的编码和数字必须逐个原样保留，中文数词用目标语言文字",
	"format":     "排版标记缺失或错位，逐个原样保留所有标记，不能空段",
	"json":       "仅返回有效 JSON 对象，不要添加解释",
}

func translationPrompt(lang string, input map[string]string, problems map[string]string) string {
	var b strings.Builder
	b.WriteString("\nOnly translate into " + map[string]string{"en": "English", "ru": "Russian (Cyrillic)"}[lang] + ". Preserve source alphanumeric codes, Latin brands, units and digits verbatim. Spell Chinese number words as words. Do not add digits. Keep ⟦p…⟧, ⟦T…⟧, ⟦B⟧, ⟦/B⟧, ⟦br⟧ unchanged, in their original paragraphs. Do not insert line breaks. ")
	if lang == "ru" {
		b.WriteString("Never use English or Latin pinyin for descriptive words. Translate EVERY Chinese character including suffixes attached to model codes. Use Cyrillic unless the glossary specifies an international brand. A Russian preposition followed by pinyin is invalid. ")
	}
	for _, term := range catalogTerms {
		for _, source := range input {
			if brandSource(source, term.chinese) {
				target := term.russian
				if lang == "en" {
					target = term.english
				}
				fmt.Fprintf(&b, "%s → %s; ", term.chinese, target)
				break
			}
		}
	}
	for _, field := range translationFieldLimits {
		if input[field.key] != "" && problems[field.key] != "" {
			fmt.Fprintf(&b, "\n上次 %s 校验失败：%s。", field.key, translationHints[problems[field.key]])
		}
	}
	return b.String()
}

func (job translationJob) publicStatus() TranslationStatus {
	status := job.TranslationStatus
	status.Problems = map[string]string{}
	for k, active := range job.Targets {
		if !active || !strings.HasPrefix(k, "error:") {
			continue
		}
		field, reason, ok := strings.Cut(strings.TrimPrefix(k, "error:"), ":")
		if ok && translationHints[reason] != "" {
			status.Problems[field] = reason
		}
	}
	return status
}

// 仅在本次重试的 targets 中保存字段和原因代码，不保存模型原始回答或请求内容。
func (job *translationJob) rememberProblems(pending map[string]string, problems map[string]string) {
	for k := range job.Targets {
		if strings.HasPrefix(k, "error:") {
			delete(job.Targets, k)
		}
	}
	if len(problems) == 0 {
		return
	}
	if len(job.Targets) == 0 {
		job.Targets = map[string]bool{}
		for key := range pending {
			job.Targets[key] = true
		}
	}
	for key, reason := range problems {
		if pending[key] != "" {
			job.Targets["error:"+key+":"+reason] = true
		}
	}
}
