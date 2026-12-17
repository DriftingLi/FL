package portalproduct

import (
	"errors"
	"fmt"
	"testing"
	"time"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/testutil"
)

func TestTranslationAuditBulkPostgres(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	ctx := t.Context()
	s := newTestService(t, db)
	draft := Fields{Category: "large-forklifts", Cover: "/existing.png", NameZH: "电动叉车", NameEN: "Electric forklift", NameRU: "Electric forklift", Model: "杭叉 A30", ModelEN: "Hangcha A30", ModelRU: "Hangcha A30", Description: "简介", DescriptionEN: "Summary"}
	var products []Product
	for i := 0; i < 105; i++ {
		products = append(products, Product{Code: fmt.Sprintf("audit-%03d", i), Draft: draft, Live: draft, Published: true, Version: 1})
	}
	if err := db.Create(&products).Error; err != nil {
		t.Fatal(err)
	}
	scan, err := s.translationAudit(ctx, nil)
	if err != nil || scan.Scanned < 105 || len(scan.Rows) < 105 {
		t.Fatal(err, scan.Scanned, len(scan.Rows))
	}
	count := 0
	for _, r := range scan.Rows {
		if r.Name != draft.NameZH || r.Code[:min(len(r.Code), 6)] != "audit-" {
			continue
		}
		count++
		if r.Product != nil || len(r.Issues) != 2 || !r.Issues[0].Manual || r.Issues[1].Manual || len(r.LiveIssues) != 2 {
			t.Fatal(r)
		}
	}
	if count != 105 {
		t.Fatal(count)
	}
	first := TranslationRepair{Code: products[0].Code, Version: 1, Fields: []string{"description_ru"}, Replace: []string{"name_ru"}}
	second := TranslationRepair{Code: products[1].Code, Version: 2, Fields: []string{"description_ru"}}
	if err = s.repairTranslations(ctx, []TranslationRepair{second, first}); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	var jobs int64
	if err = db.Model(&translationJob{}).Where("code = ?", first.Code).Count(&jobs).Error; err != nil || jobs != 0 {
		t.Fatal(jobs, err)
	}
	second.Version = 1
	items := []TranslationRepair{first, second}
	if err = s.repairTranslations(ctx, items); err != nil {
		t.Fatal(err)
	}
	if err = s.repairTranslations(ctx, items); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	codes := []string{first.Code, second.Code}
	snapshot := func() []TranslationAuditRow {
		t.Helper()
		a, e := s.translationAudit(ctx, codes)
		if e != nil || a.Scanned != 2 || len(a.Rows) != 2 || a.Rows[0].Product == nil {
			t.Fatal(a, e)
		}
		return a.Rows
	}
	if r := snapshot()[0]; r.Status.Status != translationQueued || r.Product.Draft.NameRU != draft.NameRU {
		t.Fatal(r)
	}
	for range 2 {
		if err := s.runTranslation(ctx, translationFake(func() (string, error) {
			return `{"name_ru":"Электропогрузчик","description_ru":"Описание","name_en":"overwrite"}`, nil
		})); err != nil {
			t.Fatal(err)
		}
	}
	rows := snapshot()
	p := rows[0].Product
	if len(rows[0].Issues) != 0 || len(rows[0].LiveIssues) != 2 || p.Draft.NameEN != draft.NameEN || p.Draft.NameRU != "Электропогрузчик" || p.Live.NameRU != draft.NameRU || p.State != StatePending {
		t.Fatal(rows[0], p)
	}
	if rows[1].Product.Draft.NameRU != draft.NameRU || len(rows[1].Issues) != 1 || rows[1].Product.Draft.DescriptionRU != "Описание" {
		t.Fatal(rows[1])
	}
	if err := s.SetPublished(ctx, []Change{{Code: p.Code, Version: p.Version}}, true); err != nil {
		t.Fatal(err)
	}
	if r := snapshot()[0]; len(r.LiveIssues) > 0 || r.Product.Live.NameRU != p.Draft.NameRU {
		t.Fatal(r)
	}
}

func TestAuditExplicitPermissionAndConcurrentEdit(t *testing.T) {
	ctx := t.Context()
	db := portalMemoryDB(t)
	s := newTestService(t, db)
	p := Product{Code: "review", Draft: Fields{Category: "large-forklifts", NameZH: "叉车", NameEN: "Forklift", NameRU: "Forklift"}, Version: 1}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	for _, bad := range []TranslationRepair{
		{Code: p.Code, Version: 1, Fields: []string{"name_ru"}},
		{Code: p.Code, Version: 1, Replace: []string{"name_en"}},
		{Code: p.Code, Version: 1, Replace: []string{"name_ru", "name_ru"}},
		{Code: p.Code, Version: 1, Fields: []string{"invalid"}},
	} {
		if err := s.repairTranslations(ctx, []TranslationRepair{bad}); err == nil {
			t.Fatal(bad)
		}
	}
	item := TranslationRepair{Code: p.Code, Version: 1, Replace: []string{"name_ru"}}
	if err := s.repairTranslations(ctx, []TranslationRepair{item}); err != nil {
		t.Fatal(err)
	}
	if err := s.runTranslation(ctx, translationFake(func() (string, error) {
		p.Draft.NameRU = "Manual override"
		_, err := s.Save(ctx, p.Code, 1, p.Draft)
		return `{"name_ru":"Погрузчик"}`, err
	})); err != nil {
		t.Fatal(err)
	}
	var fresh Product
	if err := db.First(&fresh, "code = ?", p.Code).Error; err != nil || fresh.Draft.NameRU != "Manual override" || fresh.Version != 2 {
		t.Fatal(fresh, err)
	}
	if err := s.repairTranslations(ctx, []TranslationRepair{item}); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	item.Version = 2
	if err := s.repairTranslations(ctx, []TranslationRepair{item}); err != nil {
		t.Fatal(err)
	}
	if err := s.runTranslation(ctx, translationFake(func() (string, error) { return `{"name_ru":"Forklift"}`, nil })); err != nil {
		t.Fatal(err)
	}
	if err := db.First(&fresh, "code = ?", p.Code).Error; err != nil || fresh.Draft.NameRU != "Manual override" || fresh.Version != 2 {
		t.Fatal(fresh, err)
	}
	if job := getTranslationJob(t, db, p.Code); job.Status != translationQueued || job.Reason != "invalid_output" || job.Generated["name_ru"] {
		t.Fatal(job)
	}
}

func TestAuditExplicitReplacementFailureStates(t *testing.T) {
	ctx := t.Context()
	db := portalMemoryDB(t)
	s := newTestService(t, db)
	newProduct := func(code string) Product {
		p := Product{Code: code, Draft: Fields{Category: "large-forklifts", NameZH: "叉车", NameEN: "Forklift", NameRU: "Forklift"}, Version: 1}
		if err := db.Create(&p).Error; err != nil {
			t.Fatal(err)
		}
		return p
	}
	// 历史人工译文必须逐字段显式授权；模型反复给出无效输出时不能静默标成 done。
	p := newProduct("retry-exhausted")
	item := TranslationRepair{Code: p.Code, Version: p.Version, Replace: []string{"name_ru"}}
	if err := s.repairTranslations(ctx, []TranslationRepair{item}); err != nil {
		t.Fatal(err)
	}
	for attempt := 1; attempt <= translationAttempts; attempt++ {
		if err := s.runTranslation(ctx, translationFake(func() (string, error) { return `{"name_ru":"Forklift"}`, nil })); err != nil {
			t.Fatal(err)
		}
		job := getTranslationJob(t, db, p.Code)
		want := translationQueued
		if attempt == translationAttempts {
			want = translationFailed
		}
		if job.Status != want || job.Reason != "invalid_output" || job.Attempts != attempt || job.Generated["name_ru"] {
			t.Fatalf("attempt %d: %+v", attempt, job)
		}
		if job.Status == translationQueued {
			if err := db.Model(&job).Update("ready_at", time.Now()).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	var fresh Product
	if err := db.First(&fresh, "code = ?", p.Code).Error; err != nil || fresh.Draft.NameRU != "Forklift" || fresh.Version != p.Version {
		t.Fatalf("failed replacement must not touch manual draft: %+v %v", fresh, err)
	}
	// 非重试类模型错误（如模型未绑定）一次失败即终止，不能落到 done。
	p2 := newProduct("config-failure")
	if err := s.repairTranslations(ctx, []TranslationRepair{{Code: p2.Code, Version: p2.Version, Replace: []string{"name_ru"}}}); err != nil {
		t.Fatal(err)
	}
	if err := s.runTranslation(ctx, translationFake(func() (string, error) { return "", aiassistant.ErrFeatureModelUnbound })); err != nil {
		t.Fatal(err)
	}
	job2 := getTranslationJob(t, db, p2.Code)
	if job2.Status != translationFailed || job2.Reason != "model_unbound" || job2.Attempts != 1 || job2.Generated["name_ru"] {
		t.Fatalf("non-retryable failure: %+v", job2)
	}
	// 失败后仍可从检测弹窗重新勾选同一字段：授权必须重新建立，不能被清成普通补译。
	if err := s.repairTranslations(ctx, []TranslationRepair{item}); err != nil {
		t.Fatalf("failed replacement should remain selectable: %v", err)
	}
	if job := getTranslationJob(t, db, p.Code); job.Status != translationQueued || job.Attempts != 0 || job.Reason != "" || !job.Targets["replace:name_ru"] {
		t.Fatalf("re-selected job: %+v", job)
	}
}
