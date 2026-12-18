package main

import "testing"

func TestDiscovery(t *testing.T) {
	p := product{Code: "A", Draft: fields{Name: "杭州叉车新配套件", Description: "测试组件，测试组件"}, Live: fields{Name: "杭州叉车新配套件"}}
	r := scan([]product{p, p}, nil, map[string][]string{"测试组件": {"test component", "тестовый компонент"}})
	if r.Products != 1 || r.Hits["杭叉"] != 1 || r.WithNameTerm != 1 {
		t.Fatal(r)
	}
	prev := map[string]bool{}
	for _, c := range r.Candidates {
		prev[c.Term] = true
		if c.Term == "测试组件" && (c.Products != 1 || c.Occurrences != 2 || c.English != "test component") {
			t.Fatal(c)
		}
	}
	if !prev["测试组件"] || len(scan([]product{p}, prev, nil).Candidates) != 0 {
		t.Fatal(prev)
	}
}
