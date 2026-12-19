package portalshowcase

import (
	"errors"
	"forklift-training/internal/testutil"
	"testing"
)

func TestKeepUnchangedTranslations(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Entry{}, &Translation{}); err != nil {
		t.Fatal(err)
	}
	e := Entry{Code: "test", Draft: Content{Languages: map[string]Language{"zh": {Copy: Copy{Title: "标题", Summary: "简介"}}}}}
	save := func(old Content) map[string]string {
		t.Helper()
		if err := schedule(db, &e, old, ""); err != nil {
			t.Fatal(err)
		}
		var jobs []Translation
		if err := db.Find(&jobs).Error; err != nil {
			t.Fatal(err)
		}
		out := map[string]string{}
		for _, job := range jobs {
			out[job.Field] = job.ID
		}
		return out
	}
	before := save(Content{})
	old := e.Draft
	e.Draft.Country = "RU"
	after := save(old)
	if len(after) != 4 {
		t.Fatal(after)
	}
	for k, id := range before {
		if after[k] != id {
			t.Fatal("job restarted", k)
		}
	}
	e.Draft.Languages = map[string]Language{"zh": {Copy: Copy{Title: "新标题", Summary: "简介"}}, "en": {Copy: Copy{Summary: "manual"}}}
	changed := save(old)
	if len(changed) != 3 || changed["ru:summary"] != after["ru:summary"] || changed["en:title"] == after["en:title"] || e.Status["en:summary"] != "manual" {
		t.Fatal(changed, e.Status)
	}
}

func TestFailureState(t *testing.T) {
	for msg, want := range map[string]string{"401 Unauthorized": "failed_auth", "402 insufficient balance": "failed_balance", "context deadline exceeded": "failed_network", "429": "failed_limit", "译文校验未通过": "failed_validation", "未绑定模型": "failed_config", "unexpected": "failed"} {
		if got := failureState(errors.New(msg)); got != want {
			t.Errorf("%s: %s", msg, got)
		}
	}
}
