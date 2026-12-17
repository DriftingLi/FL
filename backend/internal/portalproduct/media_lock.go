package portalproduct

import (
	"errors"
	"slices"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// mediaIDsOf 收集若干 Fields 引用的全部媒体 ID（封面/附图/所有语言详情图，去重保序）。
// 只收媒体 ID；以 / 开头的遗留静态路径不是媒体行，跳过。
func mediaIDsOf(fields ...Fields) []string {
	seen := make(map[string]bool)
	ids := make([]string, 0, 8)
	add := func(id string) {
		if id == "" || id[0] == '/' || seen[id] {
			return
		}
		seen[id] = true
		ids = append(ids, id)
	}
	for _, f := range fields {
		add(f.Cover)
		add(f.Image2)
		add(f.Image3)
		for _, group := range f.DetailImages {
			for _, id := range group {
				add(id)
			}
		}
	}
	return ids
}

// ensureMediaExists 供保留旧错误文案的调用点使用：id 必须对应一条媒体行。
func ensureMediaExists(db *gorm.DB, id string) error {
	var image Media
	if err := db.Select("id").First(&image, "id = ?", id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return InputError("产品图片不存在")
		}
		return err
	}
	return nil
}

// lockMedia 在写事务里按 ID 升序对本次引用的媒体行加共享锁（Postgres FOR SHARE；SQLite 忽略锁子句），
// 并核对每一条都还存在。
//
// 作用：回收任务删媒体行前会对候选行加排他锁（FOR UPDATE）并重查引用集；共享锁让
// 「保存引用它」与「判定无人引用并删掉它」互斥，避免刚保存的产品指向已被回收的图片。
// 锁按 ID 排序，多个并发保存不会因加锁顺序互等。
func lockMedia(tx *gorm.DB, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	// 去重后再核对条数：同一张图被多个产品引用时调用方会重复传同一个 ID。
	seen := make(map[string]bool, len(ids))
	ordered := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		ordered = append(ordered, id)
	}
	if len(ordered) == 0 {
		return nil
	}
	slices.Sort(ordered)
	var rows []Media
	if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
		Select("id").Where("id IN ?", ordered).Order("id").Find(&rows).Error; err != nil {
		return err
	}
	if len(rows) != len(ordered) {
		return InputError("图片不存在")
	}
	return nil
}
