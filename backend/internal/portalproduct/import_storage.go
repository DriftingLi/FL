package portalproduct

import (
	"context"
	"time"

	"golang.org/x/sync/errgroup"
	"gorm.io/gorm"
)

const importWorkers = 3

func (s *Service) persistPreview(ctx context.Context, images map[string]pendingMedia, batch *importBatch) error {
	names := sortedImageNames(images)
	rows := make([]Media, len(names))
	workers, work := errgroup.WithContext(ctx)
	workers.SetLimit(importWorkers)
	for i, name := range names {
		if work.Err() != nil {
			break
		}
		workers.Go(func() error {
			image := images[name]
			if err := s.storeMedia(work, &image); err != nil {
				return err
			}
			rows[i] = image.Media
			return nil
		})
	}
	err := workers.Wait()
	if err == nil {
		err = ctx.Err()
	}
	if err == nil {
		err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if len(rows) > 0 {
				if err := tx.CreateInBatches(&rows, 100).Error; err != nil {
					return err
				}
			}
			batch.ExpiresAt = time.Now().Add(30 * time.Minute)
			return tx.Create(batch).Error
		})
	}
	if err != nil {
		s.rollbackMedia(ctx, rows)
	}
	return err
}

func (s *Service) rollbackMedia(ctx context.Context, rows []Media) {
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	var workers errgroup.Group
	workers.SetLimit(importWorkers)
	for _, row := range rows {
		if cleanup.Err() != nil {
			break
		}
		if row.StorageURL != "" {
			workers.Go(func() error { return s.files.DeleteWithContext(cleanup, row.StorageURL) })
		}
	}
	_ = workers.Wait()
}
