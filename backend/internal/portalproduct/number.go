package portalproduct

import (
	"fmt"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func createProduct(tx *gorm.DB, product *Product, explicitCodes map[string]bool) error {
	automatic := product.Code == ""
	for {
		if automatic {
			var number int64
			err := tx.Raw(`INSERT INTO portal_product_number_counter (id, last_number) VALUES (1, 1)
				ON CONFLICT (id) DO UPDATE SET last_number = portal_product_number_counter.last_number + 1
				RETURNING last_number`).Row().Scan(&number)
			if err != nil {
				return err
			}
			product.Code = fmt.Sprintf("prd-%06d", number)
			if explicitCodes[product.Code] {
				continue
			}
		}
		result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(product)
		if result.Error != nil || result.RowsAffected == 1 {
			return result.Error
		}
		if !automatic {
			return ErrConflict
		}
	}
}
