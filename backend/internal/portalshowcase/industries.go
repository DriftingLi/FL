package portalshowcase

// Stable IDs are shared with existing drafts, published relations and URL filters.
func industryCatalog() []Industry {
	return []Industry{
		{ID: "warehousing", Names: map[string]string{"zh": "仓储物流", "en": "Warehousing & Logistics", "ru": "Складская логистика"}, Rank: 0, Enabled: true, Version: 1},
		{ID: "ports", Names: map[string]string{"zh": "港口码头", "en": "Ports & Terminals", "ru": "Порты и терминалы"}, Rank: 1, Enabled: true, Version: 1},
		{ID: "construction", Names: map[string]string{"zh": "建筑施工", "en": "Construction", "ru": "Строительство"}, Rank: 2, Enabled: true, Version: 1},
		{ID: "mining", Names: map[string]string{"zh": "矿山开采", "en": "Mining", "ru": "Горные работы"}, Rank: 3, Enabled: true, Version: 1},
		{ID: "manufacturing", Names: map[string]string{"zh": "工业制造", "en": "Industrial Manufacturing", "ru": "Промышленное производство"}, Rank: 4, Enabled: true, Version: 1},
		{ID: "agriculture", Names: map[string]string{"zh": "农林作业", "en": "Agriculture & Forestry", "ru": "Сельское и лесное хозяйство"}, Rank: 5, Enabled: true, Version: 1},
		{ID: "roads", Names: map[string]string{"zh": "道路建设", "en": "Road Construction", "ru": "Дорожное строительство"}, Rank: 6, Enabled: true, Version: 1},
		{ID: "parts", Names: map[string]string{"zh": "设备维修与配件供应", "en": "Parts & Maintenance", "ru": "Запчасти и обслуживание"}, Rank: 7, Enabled: true, Version: 1},
	}
}
