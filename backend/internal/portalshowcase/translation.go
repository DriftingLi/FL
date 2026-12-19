package portalshowcase

import (
	"context"
	"forklift-training/internal/portalproduct"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"reflect"
	"strings"
	"time"
)

type field struct {
	Value string
	Doc   *portalproduct.RichDocument
}

func fields(l Language) map[string]field {
	out := map[string]field{"title": {Value: l.Title}, "summary": {Value: l.Summary}, "seo": {Value: l.SEO}, "description": {Value: l.Description}}
	for id, t := range l.Blocks {
		out[id+".doc"] = field{}
		out[id+".caption"] = field{Value: t.Caption}
		if t.Doc != nil {
			v, _ := t.Doc.Plain()
			out[id+".doc"] = field{v, t.Doc}
		}
	}
	return out
}
func setField(d *Content, key string, f field) {
	lang, k, _ := strings.Cut(key, ":")
	l := d.Languages[lang]
	switch k {
	case "title":
		l.Title = f.Value
	case "summary":
		l.Summary = f.Value
	case "seo":
		l.SEO = f.Value
	case "description":
		l.Description = f.Value
	default:
		id, what, _ := strings.Cut(k, ".")
		if l.Blocks == nil {
			l.Blocks = map[string]Text{}
		}
		t := l.Blocks[id]
		if what == "caption" {
			t.Caption = f.Value
		} else {
			t.Doc = f.Doc
		}
		l.Blocks[id] = t
	}
	d.Languages[lang] = l
}
func schedule(tx *gorm.DB, e *Entry, old Content, force string) error {
	src := fields(e.Draft.Languages["zh"])
	prev := fields(old.Languages["zh"])
	status := map[string]string{}
	keep := map[string]bool{}
	for _, lang := range langs[1:] {
		target := fields(e.Draft.Languages[lang])
		before := fields(old.Languages[lang])
		for k, v := range src {
			key := lang + ":" + k
			state := e.Status[key]
			t := target[k]
			if v.Value == "" {
				if state == "done" && reflect.DeepEqual(before[k], t) {
					setField(&e.Draft, key, field{})
				}
				continue
			}
			if force != key && t.Value != "" && !reflect.DeepEqual(before[k], t) {
				state = "manual"
				if prev[k].Value != "" && !reflect.DeepEqual(prev[k], v) {
					state = "review"
				}
			} else if force != key && (state == "manual" || state == "review") && t.Value != "" {
				if !reflect.DeepEqual(prev[k], v) {
					state = "review"
				}
			} else if force != key && reflect.DeepEqual(prev[k], v) && reflect.DeepEqual(before[k], t) && (state == "queued" || (force != "" && strings.HasPrefix(state, "failed"))) {
				keep[key] = true
			} else if force == key || !reflect.DeepEqual(prev[k], v) || state != "done" || t.Value == "" {
				state = "queued"
			}
			status[key] = state
		}
	}
	var jobs []Translation
	if err := tx.Where("code=?", e.Code).Find(&jobs).Error; err != nil {
		return err
	}
	retained := map[string]bool{}
	for _, j := range jobs {
		if keep[j.Field] && status[j.Field] == "queued" && !retained[j.Field] {
			retained[j.Field] = true
			continue
		}
		if err := tx.Delete(&Translation{}, "id=?", j.ID).Error; err != nil {
			return err
		}
	}
	for k, state := range status {
		if state == "queued" && !retained[k] {
			if err := tx.Create(&Translation{Job: Job{ID: uuid.NewString(), Until: time.Now()}, Code: e.Code, Field: k}).Error; err != nil {
				return err
			}
		}
	}
	e.Status = status
	return tx.Save(e).Error
}
func (s *Service) Translate(ctx context.Context, m portalproduct.TranslationModel) error {
	if m == nil {
		return nil
	}
	var job Translation
	db := s.db.WithContext(ctx)
	if err := db.Transaction(func(tx *gorm.DB) error {
		r := tx.Clauses(lock).Where("until < ? AND code IN (?)", time.Now(), tx.Model(&Entry{}).Select("code").Where("kind = ?", "case")).Order("until").Limit(1).Find(&job)
		if r.Error != nil || r.RowsAffected == 0 {
			return r.Error
		}
		job.Lease = uuid.NewString()
		job.Until = time.Now().Add(21 * time.Minute)
		job.Attempts++
		return tx.Save(&job).Error
	}); err != nil || job.ID == "" {
		return err
	}
	var e Entry
	if err := db.First(&e, "kind='case' AND code=?", job.Code).Error; err != nil {
		return err
	}
	lang, key, _ := strings.Cut(job.Field, ":")
	l := e.Draft.Languages["zh"]
	src := fields(l)[key]
	sub, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	val, doc, failed := portalproduct.TranslateBlock(sub, m, lang, l.Title, src.Value, src.Doc)
	return db.Transaction(func(tx *gorm.DB) error {
		var row Entry
		if err := tx.Clauses(lock).First(&row, "kind='case' AND code=?", job.Code).Error; err != nil {
			return err
		}
		r := tx.Where("id=? AND lease=?", job.ID, job.Lease).Delete(&Translation{})
		if r.Error != nil || r.RowsAffected == 0 {
			return r.Error
		}
		if failed == nil {
			orig := fields(row.Draft.Languages[lang])[key]
			setField(&row.Draft, job.Field, field{val, doc})
			failed = validate(row, false)
			if failed != nil {
				setField(&row.Draft, job.Field, orig)
			}
		}
		reason := failureState(failed)
		if failed != nil && job.Attempts < 3 && reason != "failed_auth" && reason != "failed_balance" && reason != "failed_config" {
			job.Until = time.Now().Add(time.Minute)
			return tx.Create(&job).Error
		}
		row.Status[job.Field] = "done"
		if failed != nil {
			row.Status[job.Field] = reason
		} else {
			row.Verified = false
		}
		row.Version++
		return tx.Save(&row).Error
	})
}

// Never expose provider responses, prompts or credentials in the admin status.
func failureState(err error) string {
	if err == nil {
		return ""
	}
	msg := strings.ToLower(err.Error())
	has := func(parts ...string) bool {
		for _, p := range parts {
			if strings.Contains(msg, p) {
				return true
			}
		}
		return false
	}
	switch {
	case has("401", "403", "unauthorized", "authentication fails", "invalid api key"):
		return "failed_auth"
	case has("402", "insufficient balance", "余额不足"):
		return "failed_balance"
	case has("429", "rate limit"):
		return "failed_limit"
	case has("未绑定", "未配置", "未设置", "未启用"):
		return "failed_config"
	case has("timeout", "deadline exceeded", "connection", "dial tcp", "eof", "no such host"):
		return "failed_network"
	case has("校验", "无效", "译文", "翻译字段", "富文本"):
		return "failed_validation"
	}
	return "failed"
}
