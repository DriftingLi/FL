package portalshowcase

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

var errConflict = errors.New("版本冲突，请重新核对最新内容")
var errInvalid = errors.New("请检查内容、区块类型、长度及关联编号")
var slug = regexp.MustCompile("^[a-z0-9]+(-[a-z0-9]+)*$")
var country = regexp.MustCompile("^[A-Z]{2}$")
var lock = clause.Locking{Strength: "UPDATE"}
var langs = []string{"zh", "en", "ru"}

func refs(d Content) []string {
	ids := append([]string{d.Cover, d.Banner}, d.Gallery...)
	for _, b := range d.Blocks {
		ids = append(ids, b.Media...)
	}
	for _, l := range d.Languages {
		for _, v := range l.Overrides {
			ids = append(ids, v)
		}
	}
	slices.Sort(ids)
	return slices.DeleteFunc(slices.Compact(ids), func(v string) bool { return v == "" })
}
func validate(e Entry, release bool) error {
	d := e.Draft
	if (e.Kind != "case" && e.Kind != "solution") || len(d.Slug) > 120 || !slug.MatchString(d.Slug) || len(d.Blocks) > 40 || len(d.Products) > 20 || len(d.Gallery) > 24 || d.Country != "" && !country.MatchString(d.Country) {
		return errInvalid
	}
	if e.Kind == "case" && !slices.Contains([]string{"delivery", "parts", "application"}, d.Type) {
		return errInvalid
	}
	if release && (!e.Verified || d.Cover == "" || strings.TrimSpace(d.Languages["zh"].Title) == "" || len(d.Blocks) == 0 || e.Kind == "solution" && (len(d.Industries) == 0 || d.Languages["zh"].Summary == "")) {
		return errors.New("请先核实项目并补齐标题、封面、行业、简介及正文")
	}
	seen := map[string]bool{}
	base := append([]string{d.Cover, d.Banner}, d.Gallery...)
	for _, b := range d.Blocks {
		if !regexpID.MatchString(b.ID) || seen[b.ID] {
			return errInvalid
		}
		seen[b.ID] = true
		if release && (b.Type == "richText" || b.Type == "imageText" || b.Type == "highlights" || b.Type == "testimonial") {
			t := d.Languages["zh"].Blocks[b.ID]
			v, err := t.Doc.Plain()
			if err != nil || v == "" {
				return errors.New("请填写正文或删除空白区块")
			}
		}
		max := 0
		switch b.Type {
		case "richText", "highlights", "testimonial":
		case "image", "video", "imageText":
			max = 1
		case "gallery":
			max = 12
		default:
			return errInvalid
		}
		if len(b.Media) > max || release && max > 0 && len(b.Media) == 0 || slices.Contains(b.Media, "") {
			return errInvalid
		}
		if b.Type == "imageText" && b.Layout != "image-left" && b.Layout != "image-right" {
			return errInvalid
		}
		base = append(base, b.Media...)
	}
	for lang, l := range d.Languages {
		if !slices.Contains(langs, lang) || utf8.RuneCountInString(l.Summary) > 2000 || len(l.Title) > 1000 || len(l.SEO)+len(l.Description) > 8000 {
			return errInvalid
		}
		for k, v := range l.Overrides {
			if k == "" || !slices.Contains(base, k) || v == "" {
				return errInvalid
			}
		}
		n := 0
		for id, t := range l.Blocks {
			if !seen[id] {
				return errInvalid
			}
			n += utf8.RuneCountInString(t.Caption)
			if t.Doc != nil {
				v, err := t.Doc.Plain()
				if err != nil {
					return err
				}
				n += utf8.RuneCountInString(v)
			}
		}
		if n > 20000 {
			return errInvalid
		}
	}
	return nil
}

var regexpID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,80}$")

func (s *Service) save(ctx context.Context, in Entry) (Entry, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var old Entry
		if in.Code == "" {
			in.Code = uuid.NewString()
			in.PublishedAt = nil
			in.Live = nil
			in.Version = 0
			in.Verified = false
		} else {
			if tx.Clauses(lock).First(&old, "code=?", in.Code).Error != nil || old.Version != in.Version || old.Kind != in.Kind {
				return errConflict
			}
			if old.PublishedAt != nil && old.Draft.Slug != in.Draft.Slug {
				return errors.New("已发布标识不可修改")
			}
			in.PublishedAt = old.PublishedAt
			in.Live = old.Live
			in.Verified = old.Verified && reflect.DeepEqual(old.Draft, in.Draft)
		}
		if err := validate(in, false); err != nil {
			return err
		}
		if _, err := assetsFor(tx, in.Draft, false); err != nil {
			return err
		}
		in.Version++
		in.Status = old.Status
		if in.Draft.Languages == nil {
			return errInvalid
		}
		if err := tx.Save(&in).Error; err != nil {
			return err
		}
		return schedule(tx, &in, old.Draft, "")
	})
	return in, err
}
func assetsFor(tx *gorm.DB, d Content, release bool) (map[string]Asset, error) {
	ids := refs(d)
	assets := map[string]Asset{}
	if len(ids) == 0 {
		return assets, nil
	}
	var rows []Asset
	if err := tx.Clauses(lock).Where("id IN ?", ids).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	if len(rows) != len(ids) {
		return nil, errors.New("素材不存在")
	}
	for _, a := range rows {
		if release && (a.Auth != "public" || a.State != "ready") {
			return nil, errors.New("素材未授权或处理未完成")
		}
		assets[a.ID] = a
	}
	for _, b := range d.Blocks {
		for _, id := range b.Media {
			if (b.Type == "video") != assets[id].Video {
				return nil, errors.New("区块媒体类型不匹配")
			}
		}
	}
	for _, l := range d.Languages {
		for k, v := range l.Overrides {
			if assets[k].Video != assets[v].Video {
				return nil, errInvalid
			}
		}
	}
	return assets, nil
}
func (s *Service) act(ctx context.Context, op string, a Action) error {
	if len(a.Items) == 0 {
		a.Items = []Change{a.Change}
	}
	if len(a.Items) > 100 {
		return errInvalid
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, item := range a.Items {
			var e Entry
			if tx.Clauses(lock).First(&e, "code=?", item.Code).Error != nil || item.Version != e.Version {
				return errConflict
			}
			switch op {
			case "verification":
				e.Verified = a.Verified
			case "review":
				if e.Status[a.Field] != "review" {
					return errInvalid
				}
				e.Status[a.Field] = "manual"
			case "translation":
				if a.Field != "" && !a.Confirm {
					return errInvalid
				}
				if err := schedule(tx, &e, e.Draft, a.Field); err != nil {
					return err
				}
			case "publication":
				if err := tx.Where("code=?", e.Code).Delete(&Relation{}).Error; err != nil {
					return err
				}
				e.Live = nil
				if a.Publish {
					if err := validate(e, true); err != nil {
						return err
					}
					assets, err := assetsFor(tx, e.Draft, true)
					if err != nil {
						return err
					}
					for _, m := range assets {
						if !s.ready(tx, m) {
							return errors.New("素材文件不完整")
						}
					}
					for _, status := range e.Status {
						if status != "manual" && status != "done" && !a.Confirm {
							return errors.New("翻译存在疑点，请确认后发布")
						}
					}
					now := time.Now()
					e.PublishedAt = &now
					e.Live = &e.Draft
					for kind, list := range map[string][]string{"media": refs(e.Draft), "product": e.Draft.Products, "related": e.Draft.Related, "industry": e.Draft.Industries} {
						for _, id := range list {
							if id == "" || id == e.Code {
								return errInvalid
							}
							if err := tx.Create(&Relation{e.Code, kind, id}).Error; err != nil {
								return err
							}
						}
					}
				}
			default:
				return errInvalid
			}
			e.Version++
			if err := tx.Save(&e).Error; err != nil {
				return err
			}
		}
		return nil
	})
}
func (s *Service) entries(ctx context.Context, code string) ([]Entry, error) {
	var rows []Entry
	q := s.db.WithContext(ctx)
	if code != "" {
		q = q.Where("code=?", code)
	}
	err := q.Order("updated_at desc,code").Find(&rows).Error
	return rows, err
}
func (s *Service) industries(ctx context.Context) ([]Industry, error) {
	var list []Industry
	err := s.db.WithContext(ctx).Order("rank,id").Find(&list).Error
	return list, err
}
func (s *Service) industry(ctx context.Context, i Industry) error {
	if !slug.MatchString(i.ID) || i.Names["zh"] == "" {
		return errInvalid
	}
	v := i.Version
	i.Version++
	tx := s.db.WithContext(ctx)
	if v == 0 {
		return tx.Create(&i).Error
	}
	r := tx.Model(&i).Where("version=?", v).Select("*").Updates(&i)
	if r.RowsAffected != 1 {
		return errConflict
	}
	return r.Error
}
