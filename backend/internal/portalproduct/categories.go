package portalproduct

import (
	"embed"
	"encoding/json"
	"strings"
)

//go:embed taxonomy.json taxonomy/*.json
var taxonomyData embed.FS

var Categories = loadCategories()

var categoriesByKey = func() map[string]Category {
	result := make(map[string]Category, len(Categories))
	for _, category := range Categories {
		result[category.Key] = category
	}
	return result
}()

func loadCategories() []Category {
	var manifest struct {
		Files []string `json:"files"`
	}
	readTaxonomyFile("taxonomy.json", &manifest)
	var categories []Category
	for _, file := range manifest.Files {
		var group []Category
		readTaxonomyFile("taxonomy/"+file, &group)
		categories = append(categories, group...)
	}
	return categories
}

func readTaxonomyFile(path string, target any) {
	data, err := taxonomyData.ReadFile(path)
	if err != nil {
		panic(err)
	}
	if err := json.Unmarshal(data, target); err != nil {
		panic(err)
	}
}

func categorySubtree(key string) []string {
	keys := []string{key}
	for _, category := range Categories {
		if category.Parent == key {
			keys = append(keys, categorySubtree(category.Key)...)
		}
	}
	return keys
}

func categoryPath(category Category) string {
	names := []string{category.Name}
	for category.Parent != "" {
		category = categoriesByKey[category.Parent]
		names = append([]string{category.Name}, names...)
	}
	return strings.Join(names, " > ")
}

func importCategory(value string) (string, error) {
	if category, ok := categoriesByKey[value]; ok && category.Parent != "" {
		return category.Key, nil
	}
	if value == "小型叉车" {
		return "small-forklifts", nil
	}
	match := ""
	for _, category := range Categories {
		if category.Parent == "" {
			continue
		}
		if value == categoryPath(category) {
			return category.Key, nil
		}
		if value != "" && (value == category.Name || value == category.MallName) {
			if match != "" {
				return "", InputError("分类名称重复，请填写完整分类路径或分类编号")
			}
			match = category.Key
		}
	}
	if match == "" {
		return "", InputError("请选择有效的产品分类")
	}
	return match, nil
}
