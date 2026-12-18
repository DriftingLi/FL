package portalshowcase

import (
	"context"
	"fmt"
	"forklift-training/internal/portalproduct"
	"gorm.io/gorm"
	"net/url"
	"os"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

type Preview struct {
	Video    bool    `json:"video"`
	Duration float64 `json:"duration"`
	Focus    int     `json:"focus"`
}
type Public struct {
	Code   string                        `json:"code"`
	Kind   string                        `json:"kind"`
	Date   time.Time                     `json:"publishedAt"`
	Data   Content                       `json:"data"`
	Models []portalproduct.PublicProduct `json:"models"`
	Media  map[string]Preview            `json:"media"`
}
type Collection struct {
	Items      []Public            `json:"items"`
	Industries []Industry          `json:"industries"`
	Total      int                 `json:"total"`
	Filters    map[string][]string `json:"filters"`
}

func enabled(k string) bool { return os.Getenv("PORTAL_"+strings.ToUpper(k)+"S") != "off" }
func (s *Service) visible(db *gorm.DB) *gorm.DB {
	kinds := []string{}
	for _, k := range []string{"case", "solution"} {
		if enabled(k) {
			kinds = append(kinds, k)
		}
	}
	bad := db.Model(&Relation{}).Select("code").Joins("LEFT JOIN portal_media m ON m.id=target").Where("kind='media' AND (m.id IS NULL OR m.auth <> 'public' OR m.state <> 'ready')")
	return db.Model(&Entry{}).Where("live IS NOT NULL AND kind IN ? AND code NOT IN (?)", kinds, bad)
}
func (s *Service) public(ctx context.Context, kind, detail, product string, q url.Values) (Collection, error) {
	out := Collection{Items: []Public{}, Industries: []Industry{}, Filters: map[string][]string{}}
	db := s.db.WithContext(ctx)
	if detail == "" && (q.Get("related") != "" || q.Get("sitemap") == "1") {
		kind = ""
	}
	var rows []Entry
	if err := s.visible(db).Select("code,kind,live,published_at").Order("code").Find(&rows).Error; err != nil {
		return out, err
	}
	if len(rows) == 0 {
		return out, nil
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Live.Rank < rows[j].Live.Rank })
	ids := []string{}
	valid := map[string]bool{}
	for _, row := range rows {
		if row.Live == nil {
			continue
		}
		valid[row.Code] = true
		ids = append(ids, refs(*row.Live)...)
	}
	var assets []Asset
	if err := db.Where("id IN ? AND auth=? AND state=?", ids, "public", "ready").Find(&assets).Error; err != nil {
		return out, err
	}
	media := map[string]Preview{}
	for _, a := range assets {
		media[a.ID] = Preview{a.Video, a.Duration, a.Focus}
	}
	industries, err := s.industries(ctx)
	if err != nil {
		return out, err
	}
	models := map[string]portalproduct.PublicProduct{}
	if s.products != nil {
		ps, err := s.products.Public(ctx, "")
		if err != nil {
			return out, err
		}
		for _, p := range ps {
			models[p.Code] = p
		}
	}
	add := func(key, v string) {
		if v != "" && !slices.Contains(out.Filters[key], v) {
			out.Filters[key] = append(out.Filters[key], v)
		}
	}
	used := map[string]bool{}
	for _, r := range rows {
		if r.Live == nil {
			continue
		}
		d := *r.Live
		if r.PublishedAt == nil {
			continue
		}
		add("kinds", r.Kind)
		if r.Kind == "solution" {
			for _, i := range d.Industries {
				add("solutions", i)
			}
		}
		for _, i := range d.Industries {
			used[i] = true
		}
		if kind != "" && r.Kind != kind {
			continue
		}
		d.Related = slices.DeleteFunc(d.Related, func(code string) bool { return !valid[code] })
		d.Products = slices.DeleteFunc(d.Products, func(code string) bool { _, ok := models[code]; return !ok })
		item := Public{r.Code, r.Kind, *r.PublishedAt, d, []portalproduct.PublicProduct{}, map[string]Preview{}}
		search := []string{r.Code}
		for _, code := range d.Products {
			p := models[code]
			p.Description = ""
			p.DescriptionI18n = nil
			item.Models = append(item.Models, p)
			search = append(search, p.Model, code)
			if !slices.Contains(d.Categories, p.Category) {
				d.Categories = append(d.Categories, p.Category)
			}
		}
		if r.Kind == "case" {
			add("type", d.Type)
			add("country", d.Country)
			for _, i := range d.Industries {
				add("industry", i)
			}
			for _, c := range d.Categories {
				add("category", c)
			}
		}
		if detail != "" && d.Slug != detail || product != "" && !slices.Contains(d.Products, product) || q.Get("featured") == "1" && !d.Featured {
			continue
		}
		if v := q.Get("type"); v != "" && v != d.Type {
			continue
		}
		if v := q.Get("country"); v != "" && v != d.Country {
			continue
		}
		if v := q.Get("industry"); v != "" && !slices.Contains(d.Industries, v) {
			continue
		}
		if v := q.Get("category"); v != "" && !slices.ContainsFunc(d.Categories, func(c string) bool { return portalproduct.CategoryIncludes(v, c) }) {
			continue
		}
		for _, l := range d.Languages {
			search = append(search, l.Title, l.Summary)
		}
		if !strings.Contains(strings.ToLower(strings.Join(search, " ")), strings.ToLower(q.Get("q"))) {
			continue
		}
		for _, id := range refs(d) {
			if m, ok := media[id]; ok {
				item.Media[id] = m
			}
		}
		if detail == "" {
			d.Blocks = nil
			for k, l := range d.Languages {
				l.Blocks = nil
				d.Languages[k] = l
			}
		}
		item.Data = d
		out.Items = append(out.Items, item)
	}
	for _, i := range industries {
		if i.Enabled && used[i.ID] {
			if _, ok := media[i.Cover]; !ok {
				i.Cover = ""
			}
			out.Industries = append(out.Industries, i)
		}
	}
	if origin := q.Get("related"); origin != "" && detail == "" {
		var source Public
		for _, item := range out.Items {
			if item.Code == origin {
				source = item
			}
		}
		direct := func(item Public) bool {
			return slices.Contains(source.Data.Related, item.Code) || slices.Contains(item.Data.Related, origin)
		}
		out.Items = slices.DeleteFunc(out.Items, func(item Public) bool {
			return item.Code == origin || !direct(item) && !slices.ContainsFunc(source.Data.Industries, func(k string) bool { return slices.Contains(item.Data.Industries, k) })
		})
		sort.SliceStable(out.Items, func(i, j int) bool { return direct(out.Items[i]) && !direct(out.Items[j]) })
	}
	if q.Get("featured") == "1" || product != "" || q.Get("related") != "" {
		count := map[string]int{}
		out.Items = slices.DeleteFunc(out.Items, func(item Public) bool {
			limit := 3
			if q.Get("featured") == "1" && item.Kind == "solution" {
				limit = 6
			}
			count[item.Kind]++
			return count[item.Kind] > limit
		})
	}
	out.Total = len(out.Items)
	if kind == "case" && detail == "" {
		p, _ := strconv.Atoi(q.Get("page"))
		start := (min(out.Total/12+2, max(1, p)) - 1) * 12
		out.Items = out.Items[min(start, out.Total):min(start+12, out.Total)]
	}
	return out, nil
}
func (s *Service) Inquiry(ctx context.Context, kind, code, lang string) string {
	if !slices.Contains(langs, lang) {
		lang = "zh"
	}
	prefix := ""
	if lang != "zh" {
		prefix = "/" + lang
	}
	link := func(title, path string, models []string) string {
		return fmt.Sprintf("咨询来源：%s · %s · %s\n关联型号：%s\n来源页面：https://www.hrwai.cn%s/%s\n", kind, title, lang, strings.Join(models, ", "), prefix, path)
	}
	if kind == "product" {
		p, err := s.products.Detail(ctx, code)
		if err == nil {
			return link(p.Name[lang], "product/"+url.PathEscape(p.Code), []string{p.Model})
		}
		return ""
	}
	if kind != "case" && kind != "solution" {
		return ""
	}
	list, err := s.public(ctx, "", "", "", nil)
	if err != nil {
		return ""
	}
	for _, i := range list.Items {
		if i.Code == code && i.Kind == kind {
			models := []string{}
			for _, p := range i.Models {
				models = append(models, p.Model)
			}
			return link(i.Data.Languages["zh"].Title, kind+"s/"+i.Data.Slug, models)
		}
	}
	return ""
}
