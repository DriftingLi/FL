package portalproduct

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/cloudwego/eino/schema"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/testutil"
)

type russianOnlyModel struct{ t *testing.T }

func TestTranslationRepairPostgres(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	s := newTestService(t, db)
	ctx := t.Context()
	p := Product{Code: "repair", Version: 1, Draft: Fields{NameZH: "叉车", NameEN: "Forklift", NameRU: "Forklift"}}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	job := translationJob{Code: p.Code, TranslationStatus: TranslationStatus{Status: translationDone}, Generated: map[string]bool{"name_ru": true}, ReadyAt: time.Now()}
	if err := db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	check := func(status string, pending bool) {
		t.Helper()
		page, err := s.adminSnapshot(ctx, AdminListQuery{Keyword: p.Code})
		if err != nil || page.Translations[p.Code].Status != status || page.TranslationPending != pending {
			t.Fatal(err, page.Translations, page.TranslationPending)
		}
	}
	check(translationReview, false)
	if err := s.queueTranslation(ctx, p.Code); err != nil {
		t.Fatal(err)
	}
	check(translationQueued, true)
	if err := s.runTranslation(ctx, translationFake(func() (string, error) { return `{"name_ru":"Погрузчик"}`, nil })); err != nil {
		t.Fatal(err)
	}
	check(translationDone, false)
	var fresh Product
	if err := db.First(&fresh, "code = ?", p.Code).Error; err != nil || fresh.Draft.NameRU != "Погрузчик" || fresh.Draft.NameEN != p.Draft.NameEN {
		t.Fatal(err, fresh)
	}
}

func (m russianOnlyModel) CompleteStructured(_ context.Context, _ string, msgs []*schema.Message, spec string, _ aiassistant.StructuredCompleteOptions) (string, error) {
	var contract struct {
		Required   []string
		Properties map[string]any
	}
	if json.Unmarshal([]byte(spec), &contract) != nil || len(contract.Required) != 1 || contract.Required[0] != "name_ru" || len(contract.Properties) != 1 || contract.Properties["name_ru"] == nil || msgs[1].Content != `{"name_ru":"电动叉车"}` {
		m.t.Fatalf("unexpected request: %s %s", spec, msgs[1].Content)
	}
	return `{"name_ru":"Electric forklift"}`, nil
}

func TestTranslationRussianOnlyRecovery(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	s := newTestService(t, db)
	p := Product{Code: "ru-only", Version: 1, Draft: Fields{Category: "large-forklifts", NameZH: "电动叉车", NameEN: "Electric forklift"}}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.queueTranslation(ctx, p.Code); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= translationAttempts; i++ {
		if err := s.runTranslation(ctx, russianOnlyModel{t}); err != nil {
			t.Fatal(err)
		}
		job := getTranslationJob(t, db, p.Code)
		if job.Reason != "invalid_output" || job.Attempts != i || (i < translationAttempts && job.Status != translationQueued) || (i == translationAttempts && job.Status != translationFailed) {
			t.Fatal(job)
		}
		if err := db.Model(&job).Update("ready_at", time.Now()).Error; err != nil {
			t.Fatal(err)
		}
	}
	var fresh Product
	if err := db.First(&fresh, "code = ?", p.Code).Error; err != nil {
		t.Fatal(err)
	}
	if fresh.Draft.NameRU != "" || fresh.Version != 1 {
		t.Fatal(fresh)
	}
	fresh.Draft.Description = "简介"
	if _, err := s.Save(ctx, p.Code, fresh.Version, fresh.Draft); err != nil {
		t.Fatal(err)
	}
	run := func(reply string) {
		t.Helper()
		if err := s.runTranslation(ctx, translationFake(func() (string, error) { return reply, nil })); err != nil {
			t.Fatal(err)
		}
		fresh = Product{}
		if err := db.First(&fresh, "code = ?", p.Code).Error; err != nil {
			t.Fatal(err)
		}
	}
	run(`{"name_ru":"Forklift","description_en":"Summary","description_ru":"Описание"}`)
	job := getTranslationJob(t, db, p.Code)
	if job.Status != translationQueued || len(job.input(fresh.Draft)) != 1 || fresh.Draft.NameRU != "" || fresh.Draft.DescriptionEN != "Summary" || fresh.Draft.DescriptionRU != "Описание" {
		t.Fatal(job, fresh)
	}
	if err := db.Model(&job).Update("ready_at", time.Now()).Error; err != nil {
		t.Fatal(err)
	}
	run(`{"name_ru":"Электропогрузчик","name_en":"Overwrite"}`)
	if fresh.Draft.NameEN != p.Draft.NameEN || fresh.Draft.NameRU != "Электропогрузчик" || getTranslationJob(t, db, p.Code).Status != translationDone {
		t.Fatal(fresh)
	}
}

func TestTranslationGeneratedAndManual(t *testing.T) {
	old := Fields{NameZH: "叉车", NameEN: "Forklift", NameRU: "Forklift", Model: "CPD25"}
	job := translationJob{TranslationStatus: TranslationStatus{Status: translationDone}, Generated: map[string]bool{"name_ru": true}}
	if len(job.missing(old)) != 1 || len(translationInput(old)) != 0 {
		t.Fatal("only machine translations should be repaired")
	}
	manual := old
	manual.NameRU = "Custom"
	if !job.prepareEdit(old, &manual) || job.Generated["name_ru"] || len(job.missing(manual)) != 0 {
		t.Fatal(job)
	}
	cleared := manual
	cleared.NameRU = ""
	if !job.prepareEdit(manual, &cleared) || job.Status != translationQueued || len(job.input(cleared)) != 1 {
		t.Fatal(job)
	}
	job.Status, job.Reason = translationFailed, "invalid_output"
	if !job.prepareEdit(cleared, &manual) || job.Status != translationDone || job.Reason != "" {
		t.Fatal(job)
	}
}

func TestTranslationLanguage(t *testing.T) {
	for _, tc := range []struct {
		key, source, value string
		wrong              bool
	}{
		{"model_ru", "3吨电动叉车", "3t electric forklift", true},
		{"model_ru", "杭叉 A30", "Hangcha A30", false},
		{"model_ru", "新柴 490B", "Xinchai 490B", false},
		{"model_ru", "24伏", "24V", false},
		{"model_ru", "12伏 48伏", "12V 48V", false},
		{"model_ru", "杭叉 A30 电动", "Hangcha A30 electric", true},
		{"model_ru", "杭叉 A30", "Hangcha A30 electric", true},
		{"model_ru", "杭叉 A30", "Hangcha A35", true},
		{"model_ru", "杭叉 A30", "Heli A30", true},
		{"model_ru", "24伏", "24kg", true},
		{"model_ru", "合力 2-3T K1122", "Heli 2-3T K1122", false},
		{"description_ru", "额定载荷", "Rated load", true},
		{"description_en", "额定载荷", "额定载荷", true},
		{"name_en", "叉车", "Погрузчик", true},
		{"model_ru", "CPD25电动", "CPD25 электрический", false},
		{"name_ru", "HELI", "HELI", false},
	} {
		if wrongLanguage(tc.key, tc.source, tc.value) != tc.wrong {
			t.Error(tc)
		}
	}
}
