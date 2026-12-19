// Command portal-glossary scans a private local admin export. No database or network access.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"forklift-training/internal/portalglossary"
)

type fields struct {
	Name        string `json:"name_zh"`
	Model       string
	Description string
}
type product struct {
	Code        string
	Draft, Live fields
}
type candidate struct {
	Term                 string
	Products             int
	Occurrences          int
	ExampleCode, Context string
	English, Russian     string
}
type report struct {
	Products, WithTerm, WithNameTerm, WithModelTerm, WithDescriptionTerm int
	Hits                                                                 map[string]int
	Candidates                                                           []candidate
}

var han = regexp.MustCompile("[一-鿿]{2,}")
var generic = regexp.MustCompile("^(适用|产品|型号|使用|选配|标配|可选|参数|更多|详细|咨询|客服|提供|说明|用于|通用|专用|加厚|新款|具有|采用|配套|整机|要求|适配|标准|主要|相关)$")

func scan(rows []product, prev map[string]bool, suggestions map[string][]string) report {
	r := report{Hits: map[string]int{}, Candidates: []candidate{}}
	unique := map[string]bool{}
	counts := map[string]*candidate{}
	for _, p := range rows {
		if p.Code == "" || unique[p.Code] {
			continue
		}
		unique[p.Code] = true
		r.Products++
		terms, seen := map[string]bool{}, map[string]bool{}
		found := [3]bool{}
		for i, pair := range [][2]string{{p.Draft.Name, p.Live.Name}, {p.Draft.Model, p.Live.Model}, {p.Draft.Description, p.Live.Description}} {
			for j, src := range pair {
				if src == "" || j == 1 && src == pair[0] {
					continue
				}
				hits := portalglossary.Find(src)
				last := 0
				collect := func(piece string) {
					for _, pos := range han.FindAllStringIndex(piece, -1) {
						k := piece[pos[0]:pos[1]]
						if utf8.RuneCountInString(k) > 16 || generic.MatchString(k) || prev[k] {
							continue
						}
						c := counts[k]
						if c == nil {
							context := []rune(src)
							start := max(0, utf8.RuneCountInString(src[:last+pos[0]])-8)
							c = &candidate{Term: k, ExampleCode: p.Code, Context: string(context[start:min(len(context), start+30)])}
							if v := suggestions[k]; len(v) == 2 {
								c.English = v[0]
								c.Russian = v[1]
							}
							counts[k] = c
						}
						c.Occurrences++
						if !seen[k] {
							c.Products++
							seen[k] = true
						}
					}
				}
				for _, h := range hits {
					found[i] = true
					terms[h.Term.ZH] = true
					collect(src[last:h.Start])
					last = h.End
				}
				collect(src[last:])
			}
		}
		for k := range terms {
			r.Hits[k]++
		}
		if len(terms) > 0 {
			r.WithTerm++
		}
		if found[0] {
			r.WithNameTerm++
		}
		if found[1] {
			r.WithModelTerm++
		}
		if found[2] {
			r.WithDescriptionTerm++
		}
	}
	for _, c := range counts {
		r.Candidates = append(r.Candidates, *c)
	}
	sort.Slice(r.Candidates, func(i, j int) bool {
		a, b := r.Candidates[i], r.Candidates[j]
		if a.Products == b.Products {
			return a.Term < b.Term
		}
		return a.Products > b.Products
	})
	return r
}
func read(path string, dest any) {
	b, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(b, dest)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func main() {
	in := flag.String("input", "", "private JSON array of {code,draft,live}")
	previous := flag.String("previous", "", "prior report to exclude existing candidates")
	hints := flag.String("suggestions", "", "optional local JSON map of Chinese terms to [English,Russian]")
	out := flag.String("out", "", "private report path")
	flag.Parse()
	if *in == "" || *out == "" {
		flag.Usage()
		os.Exit(2)
	}
	var rows []product
	read(*in, &rows)
	prev := map[string]bool{}
	suggestions := map[string][]string{}
	if *previous != "" {
		var old report
		read(*previous, &old)
		for _, c := range old.Candidates {
			prev[c.Term] = true
		}
	}
	if *hints != "" {
		read(*hints, &suggestions)
	}
	for _, p := range rows {
		if strings.TrimSpace(p.Code) == "" {
			fmt.Fprintln(os.Stderr, "missing product code")
			os.Exit(2)
		}
	}
	r := scan(rows, prev, suggestions)
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		panic(err)
	}
	f, err := os.OpenFile(*out, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err == nil {
		_, err = f.Write(b)
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("products=%d matched=%d names=%d models=%d descriptions=%d terms=%d candidates=%d\n", r.Products, r.WithTerm, r.WithNameTerm, r.WithModelTerm, r.WithDescriptionTerm, len(r.Hits), len(r.Candidates))
}
