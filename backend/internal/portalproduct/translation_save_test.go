package portalproduct

import (
	"forklift-training/internal/testutil"
	"testing"
)

func TestAutoTranslateSavedDraft(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	svc := newTestService(t, db)
	ctx := t.Context()
	p := Product{Code: "saved", Draft: Fields{Category: "large-forklifts", NameZH: "叉车", Model: "电动型", Description: "中文简介", DescriptionEN: "User summary"}}
	save := func() {
		t.Helper()
		var err error
		p, err = svc.Save(ctx, p.Code, p.Version, p.Draft)
		if err != nil {
			t.Fatal(err)
		}
	}
	run := func(reply string) {
		t.Helper()
		if err := svc.runTranslation(ctx, translationFake(func() (string, error) { return reply, nil })); err != nil {
			t.Fatal(err)
		}
		var fresh Product
		if err := db.First(&fresh, "code = ?", p.Code).Error; err != nil {
			t.Fatal(err)
		}
		p = fresh
	}
	save()
	if job := getTranslationJob(t, db, p.Code); job.Status != translationQueued || len(job.input(p.Draft)) != 5 {
		t.Fatalf("create: %+v", job)
	}
	run(`{"name_en":"Forklift","name_ru":"Погрузчик","description_ru":"Описание","model_en":"Electric","model_ru":"Электро"}`)
	p.Draft.NameEN = "Custom"
	p.Draft.Order = 4
	save()
	if job := getTranslationJob(t, db, p.Code); job.Status != translationDone || job.Generated["name_en"] {
		t.Fatalf("manual edit: %+v", job)
	}
	p.Draft.NameZH = "电动叉车"
	save()
	job := getTranslationJob(t, db, p.Code)
	if job.Status != translationQueued || len(job.input(p.Draft)) != 1 || job.input(p.Draft)["name_ru"] != "电动叉车" || p.Draft.NameEN != "Custom" || p.Draft.DescriptionRU != "Описание" {
		t.Fatalf("name edit: %+v %+v", job, p.Draft)
	}
	run(`{"name_ru":"Электропогрузчик"}`)
	p.Draft.Model = "CPD25"
	p.Draft.Description = "新简介"
	save()
	if p.Draft.ModelEN != "" || p.Draft.ModelRU != "" || p.Draft.DescriptionEN != "User summary" || p.Draft.DescriptionRU != "" {
		t.Fatalf("unexpected draft: %+v", p.Draft)
	}
	if err := svc.runTranslation(ctx, translationFake(func() (string, error) {
		p.Draft.DescriptionRU = "Вручную"
		save()
		return `{"description_ru":"Автоматически"}`, nil
	})); err != nil {
		t.Fatal(err)
	}
	var final Product
	if err := db.First(&final, "code = ?", p.Code).Error; err != nil || final.Draft.DescriptionRU != "Вручную" || final.Draft.NameEN != "Custom" {
		t.Fatalf("manual translation overwritten: %+v %v", final, err)
	}
}

func TestLegacyTranslationEdit(t *testing.T) {
	old := Fields{NameZH: "叉车", NameEN: "Legacy", Description: "空缺译文"}
	draft := old
	draft.NameZH = "电动叉车"
	var job translationJob
	if !job.prepareEdit(old, &draft) || draft.NameEN != "Legacy" || len(job.input(draft)) != 1 || job.input(draft)["name_ru"] != draft.NameZH {
		t.Fatalf("legacy translations: %+v %+v", job, draft)
	}
}
