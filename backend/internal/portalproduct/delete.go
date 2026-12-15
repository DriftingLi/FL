package portalproduct

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// DeleteProduct 永久删除一款官网产品（含译文任务），用 version 做乐观锁。
//
// 口径：
//   - 产品不存在 → ErrNotFound；版本不符 → ErrConflict（与 Save/SetPublished 同义）；
//   - 事务内先删译文行、再删产品行（FK ON DELETE CASCADE 留作兜底）；
//   - 不回退自动编号计数器：已发出去的编号永久退役，避免与已导出资料重号；
//   - 图片对象与媒体行不在请求里同步删——孤儿由 CleanupMedia 按 24h TTL 与
//     「无人引用」重查后回收，保证任何并发保存/导入引用不被打断。
func (s *Service) DeleteProduct(ctx context.Context, code string, version int) error {
	if !codePattern.MatchString(code) {
		return ErrNotFound
	}
	if version < 1 {
		return InputError("请带上当前版本号")
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var product Product
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&product, "code = ?", code).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if product.Version != version {
			return ErrConflict
		}
		// 先删翻译行：注释里写明锁顺序——删除与 finishTranslation 都先锁产品行，不会互等。
		if err := tx.Exec("DELETE FROM portal_product_translations WHERE code = ?", code).Error; err != nil {
			return err
		}
		result := tx.Delete(&Product{}, "code = ? AND version = ?", code, version)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrConflict
		}
		return nil
	})
}
