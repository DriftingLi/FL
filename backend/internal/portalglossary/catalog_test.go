package portalglossary

import "testing"

func TestProtection(t *testing.T) {
	masked, restore := Protect("使用中力电动叉车，500元", "ru")
	if masked != "使用⟦G0⟧电动叉车，500⟦G1⟧" {
		t.Fatal(masked)
	}
	if s, ok := restore("Использование⟦G0⟧техники, 500⟦G1⟧"); !ok || s != "Использование EP Equipment техники, 500 CNY" {
		t.Fatal(s)
	}
	for _, bad := range []string{"⟦G1⟧⟦G0⟧", "⟦G0⟧", "⟦G0⟧⟦G0⟧⟦G1⟧"} {
		if _, ok := restore(bad); ok {
			t.Fatal(bad)
		}
	}
	if s, _ := Protect("集中力和电子元件", "en"); s != "集中力和电子元件" {
		t.Fatal(s)
	}
	if s, _ := Protect("杭州叉车和杭叉", "en"); s != "⟦G0⟧和⟦G1⟧" {
		t.Fatal(s)
	}
	if s := Exact("12伏48伏力", "ru"); s != "" {
		t.Fatal(s)
	}
	if Exact("门架", "ru") != "мачта" || Exact("杭州叉车", "ru") != "Hangcha" {
		t.Fatal("alias")
	}
}
