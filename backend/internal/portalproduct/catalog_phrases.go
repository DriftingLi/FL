package portalproduct

import (
	"regexp"
	"strings"

	"forklift-training/internal/portalglossary"
)

// Legacy voltage pairs sometimes include an isolated trailing 力. Match only the entire notation.
var voltagePair = regexp.MustCompile("^([0-9]+)伏[ ]*([0-9]+)伏力?$")
var modelSuffix = regexp.MustCompile("^[A-Za-z0-9./ +_-]*$")
var electricSeries = regexp.MustCompile("([A-Z])电([ /]|$)")
var modelSide = regexp.MustCompile(" ([左右])/")

// Only expand complete, unambiguous catalogue phrases. Never replace words in arbitrary prose.
func catalogPhrase(key, source, lang string) string {
	if phrase := portalglossary.Exact(source, lang); phrase != "" {
		return phrase
	}
	pick := func(en, ru string) string {
		if lang == "ru" {
			return ru
		}
		return en
	}
	prefix := ""
	if strings.HasPrefix(source, "适用于") {
		prefix = pick("Suitable for ", "Подходит для ")
		source = strings.TrimSpace(strings.TrimPrefix(source, "适用于"))
	}
	if strings.HasPrefix(key, "model_") {
		if parts := voltagePair.FindStringSubmatch(source); parts != nil {
			return prefix + parts[1] + "V " + parts[2] + "V"
		}

	}
	for _, brand := range brands {
		if !strings.HasPrefix(source, brand.chinese) {
			continue
		}
		rest := strings.TrimSpace(strings.TrimPrefix(source, brand.chinese))
		name := pick(brand.english, brand.russian)
		if rest == "" {
			return prefix + name
		}
		if rest == "全电动堆高车" && strings.HasPrefix(key, "name_") {
			return pick(name+" fully electric stacker", "Полностью электрический штабелёр "+name)
		}
		if !strings.HasPrefix(key, "model_") && prefix == "" {
			return ""
		}
		if strings.HasPrefix(rest, "/") {
			tail := strings.TrimPrefix(rest, "/")
			for _, other := range brands {
				if strings.HasPrefix(tail, other.chinese) {
					name += "/" + pick(other.english, other.russian)
					rest = strings.TrimSpace(strings.TrimPrefix(tail, other.chinese))
					break
				}
			}
		}
		suffix := ""
		if strings.HasSuffix(rest, "国二") {
			rest = strings.TrimSpace(strings.TrimSuffix(rest, "国二"))
			suffix = pick(" China II", " Китай II")
		}
		if !modelSuffix.MatchString(rest) {
			if !electricSeries.MatchString(rest) {
				return ""
			}
			rest = electricSeries.ReplaceAllString(rest, pick("$1 electric$2", "$1 электрическая$2"))
			rest = modelSide.ReplaceAllStringFunc(rest, func(s string) string {
				if s == " 左/" {
					return pick(" left/", " левый/")
				}
				return pick(" right/", " правый/")
			})
			if containsHan(rest) {
				return ""
			}
		}
		return prefix + strings.TrimSpace(name+" "+rest+suffix)
	}
	return ""
}
