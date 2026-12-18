package portalproduct

import (
	"forklift-training/internal/testutil"
	"testing"
)

func TestCatalogBacklog(t *testing.T) {
	if reason := checkTranslation("model_en", "G电3T 右/M300（HL）", "G Electric 3T Right/M300（HL）", 100); reason != "" {
		t.Fatal(reason)
	}
	for _, tc := range []struct {
		src, dst string
		ok       bool
	}{
		{"适用杭叉合力龙工叉车", "Подходит для вилочных погрузчиков Hangcha, Heli и Lonking", true},
		{"适用于中力诺力", "Подходит для EP/Noblelift", true},
		{"中力叉车", "Вилочный погрузчик EP Equipment", true},
		{"适用于杭州叉车", "Подходит для Hangcha", true},
		{"适用于中力", "Подходит для средней силы", false},
		{"适用于龙工", "Подходит для Heli", false},
		{"适用于龙工", "Подходит для Lonking electric", false},
		{"适用于新昌490B", "для Xinchang 490B", false},
		{"载重3.8T", "Груз 3,8 т", true},
		{"电池容量(AH)：205", "Ёмкость батареи (Ач): 205", true},
		{"电池80V", "Батарея 80А", false},
		{"电池80V", "Батарея 80 В", true},
		{"型号490B", "Модель 490В", false},
		{"型号A2-3.8吨", "Модель A2-3,8 т", true},
	} {
		if reason := checkTranslation("description_ru", tc.src, tc.dst, 2000); (reason == "") != tc.ok {
			t.Errorf("%s: %s (%s)", tc.src, tc.dst, reason)
		}
	}
}
func TestBacklogFilter(t *testing.T) {
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	d := Fields{NameZH: "驱动上面罩", NameEN: "Cover", NameRU: "Крышка", Model: "二代新款", ModelEN: "Second generation", ModelRU: "Крышка"}
	for _, code := range []string{"a", "b"} {
		status := translationDone
		if code == "b" {
			status = translationFailed
			d.ModelRU = "Второе поколение"
		}
		if err := db.Create(&Product{Code: code, Draft: d}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&translationJob{Code: code, TranslationStatus: TranslationStatus{Status: status}}).Error; err != nil {
			t.Fatal(err)
		}
	}
	for status, want := range map[string]string{"issues": "a", "review": "a", "done": "b"} {
		var codes []string
		if err := translationFilter(db.Model(&Product{}), status).Pluck("code", &codes).Error; err != nil || len(codes) != 1 || codes[0] != want {
			t.Fatal(status, err, codes)
		}
	}
}
