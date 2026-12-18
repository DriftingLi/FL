package portalproduct

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"testing"
	"time"

	"forklift-training/internal/aiassistant"
	"forklift-training/internal/testutil"

	"github.com/cloudwego/eino/schema"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type translationFake func() (string, error)

func (f translationFake) CompleteStructured(context.Context, string, []*schema.Message, string, aiassistant.StructuredCompleteOptions) (string, error) {
	return f()
}

func TestPortalProductTranslation(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &importBatch{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	service := newTestService(t, db)
	fields := Fields{
		NameZH: "电动叉车", NameEN: "Manual name", Description: "额定载荷 2.5 吨",
		Category: "large-forklifts", Cover: "/existing.png", Model: "CPD25",
	}
	batch := importBatch{
		ID: uuid.NewString(), Actor: 1, ExpiresAt: time.Now().Add(time.Minute),
		Draft: []Product{
			{Code: "translation-test", Draft: fields, Version: 1},
			{Code: "already-translated", Draft: Fields{NameZH: "叉车", NameEN: "Forklift", NameRU: "Погрузчик"}, Version: 1},
		},
	}
	if err := db.Create(&batch).Error; err != nil {
		t.Fatal(err)
	}
	for range 2 {
		codes, err := service.Confirm(t.Context(), 1, batch.ID, true)
		if err != nil || !slices.Equal(codes, []string{"translation-test", "already-translated"}) {
			t.Fatalf("confirm: %v, %v", codes, err)
		}
	}
	statuses, err := service.translationStatuses(t.Context())
	if err != nil || len(statuses) != 1 || statuses["translation-test"].Status != translationQueued {
		t.Fatalf("queued translations: %v, %v", statuses, err)
	}
	for attempt := 1; attempt <= translationAttempts; attempt++ {
		if err := service.runTranslation(t.Context(), translationFake(func() (string, error) {
			return "", context.DeadlineExceeded
		})); err != nil {
			t.Fatal(err)
		}
		job := getTranslationJob(t, db, "translation-test")
		want := translationQueued
		if attempt == translationAttempts {
			want = translationFailed
		}
		if job.Status != want || job.Attempts != attempt || job.Reason != "retryable" {
			t.Fatalf("attempt %d: %+v", attempt, job)
		}
		if err := db.Model(&job).Update("ready_at", time.Now()).Error; err != nil {
			t.Fatal(err)
		}
	}
	publish := func(version int) {
		t.Helper()
		if err := service.SetPublished(t.Context(), []Change{{Code: "translation-test", Version: version}}, true); err != nil {
			t.Fatal(err)
		}
	}
	publish(1)
	if err := service.retryTranslation(t.Context(), "translation-test"); err != nil {
		t.Fatal(err)
	}
	if err := service.runTranslation(t.Context(), translationFake(func() (string, error) {
		fields.NameRU, fields.Description = "Ручной перевод", "额定载荷 3 吨"
		_, err := service.Save(t.Context(), "translation-test", 2, fields)
		return `{"name_en":"","name_ru":"Электропогрузчик","description_en":"Rated load 2.5 t","description_ru":"Номинальная нагрузка 2,5 т"}`, err
	})); err != nil {
		t.Fatal(err)
	}
	if job := getTranslationJob(t, db, "translation-test"); job.Status != translationQueued || job.Attempts != 0 {
		t.Fatalf("stale work: %+v", job)
	}
	var product Product
	if err := db.First(&product, "code = ?", "translation-test").Error; err != nil {
		t.Fatal(err)
	}
	if product.Version != 3 || !reflect.DeepEqual(product.Draft, fields) || product.Live.Description != "额定载荷 2.5 吨" || product.Live.NameRU != "" {
		t.Fatalf("overwrote human changes or published snapshot: %+v", product)
	}
}

func TestPortalProductTranslationLeasePostgres(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	service := newTestService(t, db)
	product := Product{Code: "lease-test", Version: 1, Draft: Fields{NameZH: "侧移器"}}
	if err := db.Create(&product).Error; err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if err := service.queueTranslation(t.Context(), product.Code); err != nil {
		t.Fatal(err)
	}
	type result struct {
		job translationJob
		err error
	}
	results := make(chan result, 2)
	for range 2 {
		go func() {
			job, err := newTestService(t, db).claimTranslation(t.Context(), now.Add(time.Second))
			results <- result{job, err}
		}()
	}
	var claimed translationJob
	count := 0
	for range 2 {
		got := <-results
		if got.err != nil {
			t.Fatal(got.err)
		}
		if got.job.Lease != "" {
			claimed = got.job
			count++
		}
	}
	if count != 1 {
		t.Fatalf("same job claimed %d times", count)
	}
	if err := service.queueTranslation(t.Context(), product.Code); err != nil {
		t.Fatal(err)
	}
	if job := getTranslationJob(t, db, product.Code); job.Lease != claimed.Lease || job.Attempts != 1 {
		t.Fatalf("manual request reset active job: %+v", job)
	}
	reclaimed, err := newTestService(t, db).claimTranslation(t.Context(), claimed.ReadyAt.Add(time.Second))
	if err != nil || reclaimed.Lease == "" || reclaimed.Lease == claimed.Lease || reclaimed.Attempts != 2 {
		t.Fatalf("lease recovery: %+v, %v", reclaimed, err)
	}
	input := translationInput(product.Draft)
	if err := service.finishTranslation(t.Context(), claimed, input, nil, errors.New("late failure")); err != nil {
		t.Fatal(err)
	}
	if job := getTranslationJob(t, db, product.Code); job.Lease != reclaimed.Lease || job.Status != translationRunning {
		t.Fatalf("expired owner changed job: %+v", job)
	}
	if err := service.finishTranslation(t.Context(), reclaimed, input, map[string]string{"name_en": "Side shifter", "name_ru": "Каретка бокового смещения"}, nil); err != nil {
		t.Fatal(err)
	}
	if job := getTranslationJob(t, db, product.Code); job.Status != translationDone {
		t.Fatalf("reclaimed job did not finish: %+v", job)
	}
	var invalid InputError
	if err := service.queueTranslation(t.Context(), product.Code); !errors.As(err, &invalid) {
		t.Fatalf("expected rejection for complete translations, got %v", err)
	}
	if err := db.First(&product, "code = ?", product.Code).Error; err != nil {
		t.Fatal(err)
	}
	product.Draft.Category = "large-forklifts"
	product.Draft.NameRU = ""
	if _, err := service.Save(t.Context(), product.Code, product.Version, product.Draft); err != nil {
		t.Fatal(err)
	}
	if err := service.queueTranslation(t.Context(), product.Code); err != nil {
		t.Fatal(err)
	}
	if job := getTranslationJob(t, db, product.Code); job.Status != translationQueued || job.Attempts != 0 || job.Lease != "" {
		t.Fatalf("manual request did not reset a completed job: %+v", job)
	}
}

func TestPortalTranslationRejectsChangedNumbers(t *testing.T) {
	model := translationFake(func() (string, error) {
		return `{"name_en":"","name_ru":"","description_en":"","description_ru":"Номинальная нагрузка 3,5 т"}`, nil
	})
	if _, err := translateProduct(t.Context(), model, map[string]string{"description_ru": "额定载荷 2.5 吨"}); err == nil {
		t.Fatal("accepted a changed load rating")
	}
}

func TestTranslationContainsHan(t *testing.T) {
	for value, want := range map[string]bool{
		"": false, "CPD25": false, "3T": false, "CPCD30/1": false, "K2": false,
		"3吨电动叉车": true, "CPD25 电动": true, "电动": true,
	} {
		if got := containsHan(value); got != want {
			t.Fatalf("containsHan(%q) = %v, want %v", value, got, want)
		}
	}
}

func TestPortalProductModelTranslation(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	service := newTestService(t, db)
	product := Product{Code: "model-translation", Version: 1, Draft: Fields{
		Category: "large-forklifts", Cover: "/existing.png",
		NameZH: "叉车", NameEN: "Forklift", NameRU: "Погрузчик",
		Description: "额定载荷 2.5 吨", DescriptionEN: "Rated load 2.5 t", DescriptionRU: "Номинальная нагрузка 2,5 т",
		Model: "3吨电动叉车",
	}}
	if err := db.Create(&product).Error; err != nil {
		t.Fatal(err)
	}
	if err := service.queueTranslation(t.Context(), product.Code); err != nil {
		t.Fatalf("只有型号待译时应当允许排队：%v", err)
	}
	if err := service.runTranslation(t.Context(), translationFake(func() (string, error) {
		return `{"name_en":"","name_ru":"","description_en":"","description_ru":"","model_en":"3⟦G0⟧ electric forklift","model_ru":"3 ⟦G0⟧ электропогрузчик"}`, nil
	})); err != nil {
		t.Fatal(err)
	}
	if job := getTranslationJob(t, db, product.Code); job.Status != translationDone {
		t.Fatalf("型号补齐后应完成：%+v", job)
	}
	var translated Product
	if err := db.First(&translated, "code = ?", product.Code).Error; err != nil {
		t.Fatal(err)
	}
	if translated.Draft.ModelEN != "3T electric forklift" || translated.Draft.ModelRU != "3 T электропогрузчик" {
		t.Fatalf("型号译文未写回：%+v", translated.Draft)
	}
	if translated.Draft.NameEN != "Forklift" || translated.Draft.DescriptionRU != "Номинальная нагрузка 2,5 т" {
		t.Fatalf("人工译文被覆盖：%+v", translated.Draft)
	}
}

func TestPortalProductCodeModelSkipsTranslation(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	service := newTestService(t, db)
	fields := Fields{
		Category: "large-forklifts", Cover: "/existing.png",
		NameZH: "叉车", NameEN: "Forklift", NameRU: "Погрузчик", Model: "CPD25",
	}
	product := Product{Code: "code-model", Version: 1, Draft: fields}
	if err := db.Create(&product).Error; err != nil {
		t.Fatal(err)
	}
	if input := translationInput(product.Draft); len(input) != 0 {
		t.Fatalf("纯编码型号不应进入翻译请求：%v", input)
	}
	var invalid InputError
	if err := service.queueTranslation(t.Context(), product.Code); !errors.As(err, &invalid) {
		t.Fatalf("纯编码型号不应排队，got %v", err)
	}
}

func getTranslationJob(t *testing.T, db *gorm.DB, code string) translationJob {
	t.Helper()
	var job translationJob
	if err := db.First(&job, "code = ?", code).Error; err != nil {
		t.Fatal(err)
	}
	return job
}
