package portalproduct

import (
	"errors"
	"testing"

	"gorm.io/gorm"
)

func acceptTestFields() Fields {
	return Fields{
		Category: "large-forklifts",
		NameZH:   "适用于中力",
		NameEN:   "Suitable for EP Equipment",
		NameRU:   "Подходит для средней силы",
	}
}

func acceptTestProduct(t *testing.T, db *gorm.DB, code string) Product {
	t.Helper()
	p := Product{Code: code, Version: 1, Draft: acceptTestFields()}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&translationJob{Code: code, TranslationStatus: TranslationStatus{Status: translationReview}}).Error; err != nil {
		t.Fatal(err)
	}
	return p
}

func TestReviewConfirmationPersists(t *testing.T) {
	ctx := t.Context()
	db := portalMemoryDB(t)
	svc := newTestService(t, db)
	p := acceptTestProduct(t, db, "accept-a")

	before, err := svc.translationAudit(ctx, []string{p.Code})
	if err != nil || len(before.Rows) != 1 || len(before.Rows[0].Issues) != 1 || before.Rows[0].Issues[0].Key != "name_ru" {
		t.Fatal(err, before.Rows)
	}
	if err := svc.reviewTranslation(ctx, p.Code, TranslationDecision{Version: p.Version, Field: "name_ru"}); err != nil {
		t.Fatal(err)
	}
	job := getTranslationJob(t, db, p.Code)
	if job.Status != translationDone || job.Accepted["name_ru"] == "" || len(job.Accepted) != 1 {
		t.Fatalf("confirmed job: %+v", job)
	}
	if len(job.missing(p.Draft)) != 0 {
		t.Fatal("confirmed field must not be re-queued", job.missing(p.Draft))
	}
	after, err := svc.translationAudit(ctx, []string{p.Code})
	if err != nil || len(after.Rows) != 1 || len(after.Rows[0].Issues) != 0 || after.Rows[0].Status.Status != translationDone {
		t.Fatal(err, after.Rows)
	}

	// 改原文后摘要失配：同一字段重新被校验出来。
	if err := db.Model(&Product{}).Where("code = ?", p.Code).Updates(map[string]any{
		"draft":   fieldsJSON(Fields{Category: "large-forklifts", NameZH: "适用于合力", NameEN: "Suitable for EP Equipment", NameRU: "Подходит для средней силы"}),
		"version": gorm.Expr("version + 1"),
	}).Error; err != nil {
		t.Fatal(err)
	}
	rechecked, err := svc.translationAudit(ctx, []string{p.Code})
	if err != nil || len(rechecked.Rows) != 1 || len(rechecked.Rows[0].Issues) == 0 {
		t.Fatal(err, rechecked.Rows)
	}
}

func TestReviewRetranslateClearsAcceptance(t *testing.T) {
	ctx := t.Context()
	db := portalMemoryDB(t)
	svc := newTestService(t, db)
	p := acceptTestProduct(t, db, "accept-retranslate")
	if err := svc.reviewTranslation(ctx, p.Code, TranslationDecision{Version: p.Version, Field: "name_ru"}); err != nil {
		t.Fatal(err)
	}
	if err := svc.reviewTranslation(ctx, p.Code, TranslationDecision{Version: p.Version + 1, Field: "name_ru", Translate: true}); err != nil {
		t.Fatal(err)
	}
	job := getTranslationJob(t, db, p.Code)
	if job.Status != translationQueued || job.Accepted["name_ru"] != "" || !job.Targets[replacementKey("name_ru")] {
		t.Fatalf("after retranslate: %+v", job)
	}
}

func TestConfirmTranslationsBulk(t *testing.T) {
	ctx := t.Context()
	db := portalMemoryDB(t)
	svc := newTestService(t, db)
	a := acceptTestProduct(t, db, "confirm-a")
	b := acceptTestProduct(t, db, "confirm-b")

	if err := svc.confirmTranslations(ctx, []TranslationConfirmation{{Code: a.Code, Version: a.Version, Fields: []string{"name_en"}}}); err == nil {
		t.Fatal("field without issue must be rejected")
	}
	if err := svc.confirmTranslations(ctx, []TranslationConfirmation{{Code: a.Code, Version: a.Version + 1, Fields: []string{"name_ru"}}}); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	if err := svc.confirmTranslations(ctx, []TranslationConfirmation{{Code: a.Code, Version: a.Version, Fields: []string{"name_ru"}}, {Code: a.Code, Version: a.Version, Fields: []string{"name_ru"}}}); err == nil {
		t.Fatal("duplicate product code must be rejected")
	}
	if err := svc.confirmTranslations(ctx, []TranslationConfirmation{{Code: a.Code, Version: a.Version, Fields: []string{"name_ru"}}}); err != nil {
		t.Fatal(err)
	}
	job := getTranslationJob(t, db, a.Code)
	if job.Status != translationDone || job.Accepted["name_ru"] == "" {
		t.Fatalf("confirmed job: %+v", job)
	}
	var fresh Product
	if err := db.First(&fresh, "code = ?", a.Code).Error; err != nil || fresh.Version != a.Version+1 {
		t.Fatal(fresh.Version, err)
	}
	rows, err := svc.translationAudit(ctx, []string{a.Code, b.Code})
	if err != nil || len(rows.Rows) != 2 {
		t.Fatal(err)
	}
	for _, row := range rows.Rows {
		if row.Code == a.Code && (len(row.Issues) != 0 || row.Status.Status != translationDone) {
			t.Fatal(row)
		}
		if row.Code == b.Code && len(row.Issues) != 1 {
			t.Fatal(row)
		}
	}

	// 排队中的产品不允许确认；成功确认过（已无 issue）的字段不能重复确认。
	if err := db.Model(&translationJob{}).Where("code = ?", b.Code).Update("status", translationQueued).Error; err != nil {
		t.Fatal(err)
	}
	if err := svc.confirmTranslations(ctx, []TranslationConfirmation{{Code: b.Code, Version: b.Version, Fields: []string{"name_ru"}}}); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	if err := svc.confirmTranslations(ctx, []TranslationConfirmation{{Code: a.Code, Version: a.Version + 1, Fields: []string{"name_ru"}}}); err == nil {
		t.Fatal("issue-free field must not be confirmable again")
	}
}

func TestConfirmRejectsEmptyValue(t *testing.T) {
	db := portalMemoryDB(t)
	svc := newTestService(t, db)
	p := Product{Code: "confirm-empty", Version: 1, Draft: Fields{Category: "large-forklifts", NameZH: "电动叉车"}}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	if err := svc.confirmTranslations(t.Context(), []TranslationConfirmation{{Code: p.Code, Version: 1, Fields: []string{"name_ru"}}}); err == nil {
		t.Fatal("empty translation must not be confirmable")
	}
}

// 硬错误（中文残留等）不能通过「确认核对」洗白：单字段与批量两条路都要拒绝。
func TestConfirmRejectsHardErrors(t *testing.T) {
	db := portalMemoryDB(t)
	svc := newTestService(t, db)
	p := Product{Code: "confirm-hard", Version: 1, Draft: Fields{Category: "large-forklifts", NameZH: "电动叉车", NameEN: "Electric forklift", NameRU: "电动叉车"}}
	if err := db.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&translationJob{Code: p.Code, TranslationStatus: TranslationStatus{Status: translationReview}}).Error; err != nil {
		t.Fatal(err)
	}
	if err := svc.confirmTranslations(t.Context(), []TranslationConfirmation{{Code: p.Code, Version: 1, Fields: []string{"name_ru"}}}); err == nil {
		t.Fatal("批量确认 must reject a chinese-residue issue")
	}
	if err := svc.reviewTranslation(t.Context(), p.Code, TranslationDecision{Version: 1, Field: "name_ru"}); err == nil {
		t.Fatal("单字段确认 must reject a chinese-residue issue")
	}
	job := getTranslationJob(t, db, p.Code)
	if len(job.Accepted) != 0 {
		t.Fatalf("hard error must not be accepted: %+v", job.Accepted)
	}
}
