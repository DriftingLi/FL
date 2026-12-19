// Package portalglossary holds the reviewed terminology shared by all portal content.
package portalglossary

import (
	"embed"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

//go:embed *.json
var source embed.FS

type Entry struct {
	ZH        string   `json:"zh"`
	EN        string   `json:"en"`
	RU        string   `json:"ru"`
	Strategy  string   `json:"strategy"`
	Aliases   []string `json:"aliases,omitempty"`
	RuAliases []string `json:"ru_aliases,omitempty"`
	Category  string   `json:"-"`
}

func (e Entry) Target(lang string) string {
	if lang == "ru" {
		return e.RU
	}
	return e.EN
}

var byText = make(map[string]Entry)
var byFirst = make(map[rune][]string)

func init() {
	for _, category := range []string{"brand", "equipment", "parts", "parts_power", "phrase", "spec", "unit"} {
		raw, err := source.ReadFile(category + ".json")
		if err != nil {
			panic(err)
		}
		var rows []Entry
		if err = json.Unmarshal(raw, &rows); err != nil {
			panic(err)
		}
		for _, row := range rows {
			row.Category = category
			if category == "parts_power" {
				row.Category = "parts"
			}
			for _, key := range append([]string{row.ZH}, row.Aliases...) {
				if key == "" || row.EN == "" || row.RU == "" || byText[key].ZH != "" || (row.Strategy != "exact" && row.Strategy != "hint" && row.Strategy != "protect") {
					panic(fmt.Sprintf("invalid or duplicate portal term %q", key))
				}
				byText[key] = row
				r, _ := utf8.DecodeRuneInString(key)
				byFirst[r] = append(byFirst[r], key)
			}
		}
	}
	for _, keys := range byFirst {
		sort.Slice(keys, func(i, j int) bool { return len(keys[i]) > len(keys[j]) })
	}
}

// Entries includes aliases so legacy brand validation recognises both forms.
func Entries() []Entry {
	rows := make([]Entry, 0, len(byText))
	for key, row := range byText {
		row.ZH = key
		rows = append(rows, row)
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ZH < rows[j].ZH })
	return rows
}

func Exact(s string, lang string) string {
	e := byText[s]
	if e.Strategy == "hint" {
		return ""
	}
	return e.Target(lang)
}

type Match struct {
	Start, End int
	Term       Entry
}

func Find(s string) []Match {
	var out []Match
	end := 0
	for i, r := range s {
		if i < end {
			continue
		}
		for _, key := range byFirst[r] {
			if !strings.HasPrefix(s[i:], key) {
				continue
			}
			if key == "中力" && strings.HasSuffix(s[:i], "集") {
				continue
			}
			entry := byText[key]
			if entry.Category == "unit" {
				if key == "元" && strings.HasPrefix(s[i:], "元件") {
					continue
				}
				prev := strings.TrimSpace(s[:i])
				if len(prev) == 0 {
					continue
				}
				b := prev[len(prev)-1]
				if (b < '0' || b > '9') && !strings.HasSuffix(prev, "⟧") {
					continue
				}
			}
			end = i + len(key)
			out = append(out, Match{i, end, entry})
			break
		}
	}
	return out
}

var boundaries = regexp.MustCompile("⟦(?:G[0-9]+|p[0-9]+|T[0-9]+|br)⟧")
var placeholders = regexp.MustCompile("⟦G[0-9]+⟧")

// Mask only immutable terms. The restore function reports "placeholder" when a ⟦G…⟧ was
// dropped, repeated or expanded, and "format" when the remaining markers moved.
func Protect(s, lang string) (string, func(string) (string, string)) {
	var b strings.Builder
	var replacements []Entry
	pos := 0
	if !strings.Contains(s, "⟦G") {
		for _, m := range Find(s) {
			if m.Term.Strategy != "protect" {
				continue
			}
			b.WriteString(s[pos:m.Start])
			fmt.Fprintf(&b, "⟦G%d⟧", len(replacements))
			replacements = append(replacements, m.Term)
			pos = m.End
		}
	}
	b.WriteString(s[pos:])
	return b.String(), func(value string) (string, string) {
		if strings.Contains(s, "⟦G") {
			return value, ""
		}
		if strings.Count(value, "⟦G") != len(replacements) || !slices.Equal(placeholders.FindAllString(b.String(), -1), placeholders.FindAllString(value, -1)) {
			return "", "placeholder"
		}
		if len(replacements) > 0 && !slices.Equal(boundaries.FindAllString(b.String(), -1), boundaries.FindAllString(value, -1)) {
			return "", "format"
		}
		for i, term := range replacements {
			target := term.Target(lang)
			token := fmt.Sprintf("⟦G%d⟧", i)
			left, right, _ := strings.Cut(value, token)
			// Models can attach markers to surrounding words, including across a bold boundary.
			before := strings.TrimSuffix(strings.TrimSuffix(left, "⟦B⟧"), "⟦/B⟧")
			after := strings.TrimPrefix(strings.TrimPrefix(right, "⟦/B⟧"), "⟦B⟧")
			prev, _ := utf8.DecodeLastRuneInString(before)
			next, _ := utf8.DecodeRuneInString(after)
			if unicode.IsLetter(prev) || (term.Category == "brand" && unicode.IsDigit(prev)) || (term.ZH == "元" && unicode.IsDigit(prev)) {
				target = " " + target
			}
			if unicode.IsLetter(next) || term.Category == "brand" && (unicode.IsDigit(next) || strings.HasPrefix(after, "⟦T")) {
				target += " "
			}
			value = left + target + right
		}
		return value, ""
	}
}
