package portalshowcase

import "testing"

func TestFixedIndustries(t *testing.T) {
	ids := []string{"warehousing", "ports", "construction", "mining", "manufacturing", "agriculture", "roads", "parts"}
	rows := industryCatalog()
	if len(rows) != len(ids) {
		t.Fatal(rows)
	}
	for rank, id := range ids {
		row := rows[rank]
		if row.ID != id || row.Rank != rank || !row.Enabled {
			t.Fatal(row)
		}
		for _, lang := range langs {
			if row.Names[lang] == "" {
				t.Fatal(id, lang)
			}
		}
	}
	rows[0].Names["zh"] = ""
	if industryCatalog()[0].Names["zh"] == "" {
		t.Fatal("mutable catalog")
	}
}
