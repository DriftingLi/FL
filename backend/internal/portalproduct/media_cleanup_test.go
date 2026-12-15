package portalproduct

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"forklift-training/internal/filestore"
	"forklift-training/internal/testutil"
)

func mediaTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db := testutil.NewMemoryDB(t)
	if err := db.AutoMigrate(&Product{}, &Media{}, &importBatch{}, &translationJob{}); err != nil {
		t.Fatal(err)
	}
	return db
}

// TestUploadStoresObjectNotBytes：上传后字节在对象存储（可模拟转 WebP），DB 行不带 content。
func TestUploadStoresObjectNotBytes(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	files.convert = true
	service := New(db, files)
	ctx := t.Context()
	id, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatal(err)
	}
	var row Media
	if err := db.First(&row, "id = ?", id).Error; err != nil {
		t.Fatal(err)
	}
	if len(row.Content) != 0 {
		t.Fatalf("new media still stores bytes in PG: %d", len(row.Content))
	}
	if row.StorageURL == "" || !strings.Contains(row.StorageURL, filestore.PortalProductImageDirPrefix+"/") {
		t.Fatalf("media URL = %q, want prefix %s", row.StorageURL, filestore.PortalProductImageDirPrefix)
	}
	if !strings.HasSuffix(row.StorageURL, ".webp") || row.Type != "image/webp" {
		t.Fatalf("expected WebP object, got %q (%s)", row.StorageURL, row.Type)
	}
	if row.ByteSize <= 0 {
		t.Fatalf("byte size not recorded: %d", row.ByteSize)
	}
	// 后台私有预览能读回对象字节。
	media, err := service.Image(ctx, id, false)
	if err != nil {
		t.Fatal(err)
	}
	content, mime, err := service.ImageContent(ctx, media)
	if err != nil || mime != "image/webp" || !strings.HasPrefix(string(content), "webp:") {
		t.Fatalf("object content: %q %q %v", content, mime, err)
	}
}

// TestUploadKeepsOriginalWhenSidecarUnavailable：转换关闭时保留原格式与字节。
func TestUploadKeepsOriginalWhenSidecarUnavailable(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	service := New(db, files)
	id, err := service.Upload(t.Context(), productTestImage(t))
	if err != nil {
		t.Fatal(err)
	}
	var row Media
	if err := db.First(&row, "id = ?", id).Error; err != nil {
		t.Fatal(err)
	}
	if row.Type != "image/png" || !strings.HasSuffix(row.StorageURL, ".png") {
		t.Fatalf("original format lost: %q (%s)", row.StorageURL, row.Type)
	}
}

func TestUploadRejectsWhenStoreUnconfiguredOrFails(t *testing.T) {
	db := mediaTestDB(t)
	if _, err := New(db, nil).Upload(t.Context(), productTestImage(t)); !errors.Is(err, ErrMediaStorageUnconfigured) {
		t.Fatalf("nil store: %v", err)
	}
	files := newFakeMediaFiles()
	files.failSave = errors.New("r2 down")
	if _, err := New(db, files).Upload(t.Context(), productTestImage(t)); err == nil {
		t.Fatal("storage failure accepted")
	}
	var count int64
	if err := db.Model(&Media{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("failed upload left a media row: %d %v", count, err)
	}
}

func TestUploadDeletesObjectWhenRowInsertFails(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	if err := db.Migrator().DropTable(&Media{}); err != nil {
		t.Fatal(err)
	}
	_, err := New(db, files).Upload(t.Context(), productTestImage(t))
	if err == nil {
		t.Fatal("insert into missing table succeeded")
	}
	if files.count() != 0 {
		t.Fatalf("object was not rolled back after row insert failure: %d left", files.count())
	}
}

// TestLegacyMediaFallback：回填前旧行（content 有值、storage_url 为空）仍能读，且公开判定不变。
func TestLegacyMediaFallback(t *testing.T) {
	db := mediaTestDB(t)
	service := New(db, nil)
	legacy := Media{ID: "11111111-1111-4111-8111-111111111111", Type: "image/png", Content: productTestImage(t)}
	if err := db.Create(&legacy).Error; err != nil {
		t.Fatal(err)
	}
	media, err := service.Image(t.Context(), legacy.ID, false)
	if err != nil || len(media.Content) == 0 || media.StorageURL != "" {
		t.Fatalf("legacy read: %+v %v", media, err)
	}
	content, mime, err := service.ImageContent(t.Context(), media)
	if err != nil || mime != "image/png" || len(content) == 0 {
		t.Fatalf("legacy content: %q %q %v", content, mime, err)
	}
	empty := Media{ID: "22222222-2222-4222-8222-222222222222", Type: "image/png"}
	if err := db.Create(&empty).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := service.Image(t.Context(), empty.ID, false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("row without content or URL should be not found: %v", err)
	}
}

// TestSaveLocksMediaReferences：保存时校验引用都存在；媒体行不存在则报输入错误。
func TestSaveRejectsMissingMediaReference(t *testing.T) {
	db := mediaTestDB(t)
	service := New(db, newFakeMediaFiles())
	_, err := service.Save(t.Context(), "missing-media", 0, Fields{
		Category: "large-forklifts", NameZH: "缺图", Cover: "33333333-3333-4333-8333-333333333333",
	})
	var invalid InputError
	if !errors.As(err, &invalid) {
		t.Fatalf("missing media accepted: %v", err)
	}
}

func TestDeleteProduct(t *testing.T) {
	db := mediaTestDB(t)
	service := New(db, newFakeMediaFiles())
	ctx := t.Context()
	id, err := service.Upload(ctx, productTestImage(t))
	if err != nil {
		t.Fatal(err)
	}
	product, err := service.Save(ctx, "delete-me", 0, Fields{Category: "large-forklifts", NameZH: "待删", Cover: id})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.queueTranslation(ctx, product.Code); err != nil {
		t.Fatal(err)
	}
	if err := service.SetPublished(ctx, []Change{{Code: product.Code, Version: product.Version}}, true); err != nil {
		t.Fatal(err)
	}
	// 版本不符 → 冲突，且什么都没删。
	if err := service.DeleteProduct(ctx, product.Code, product.Version+9); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale version: %v", err)
	}
	if err := service.DeleteProduct(ctx, product.Code, product.Version+1); err != nil {
		t.Fatal(err)
	}
	if err := service.DeleteProduct(ctx, product.Code, product.Version+1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted product still deletable: %v", err)
	}
	if _, err := service.Detail(ctx, product.Code); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted product still public: %v", err)
	}
	if _, err := service.Image(ctx, id, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted product cover still public: %v", err)
	}
	var jobs, media int64
	if err := db.Model(&translationJob{}).Where("code = ?", product.Code).Count(&jobs).Error; err != nil || jobs != 0 {
		t.Fatalf("translation job survived delete: %d %v", jobs, err)
	}
	// 图片行留给回收任务：删除请求不同步删媒体。
	if err := db.Model(&Media{}).Count(&media).Error; err != nil || media != 1 {
		t.Fatalf("media rows = %d, want 1 (left for cleanup): %v", media, err)
	}
}

func TestDeleteProductPostgres(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	service := New(db, newFakeMediaFiles())
	ctx := t.Context()
	product, err := service.Save(ctx, "pg-delete", 0, Fields{Category: "large-forklifts", NameZH: "删除"})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.DeleteProduct(ctx, product.Code, product.Version); err != nil {
		t.Fatal(err)
	}
	if err := service.DeleteProduct(ctx, product.Code, product.Version); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second delete: %v", err)
	}
}

// TestDeleteProductRacesFinishTranslationPostgres 锁顺序契约：翻译收尾（先产品后译文行）
// 与删除产品（先产品后删译文行）并发时不互等；产品删成功后翻译收尾看到产品不存在即收工。
func TestDeleteProductRacesFinishTranslationPostgres(t *testing.T) {
	db := testutil.NewPostgresDB(t)
	service := New(db, newFakeMediaFiles())
	ctx := t.Context()
	product, err := service.Save(ctx, "pg-race", 0, Fields{Category: "large-forklifts", NameZH: "竞态"})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if err := service.queueTranslation(ctx, product.Code); err != nil {
		t.Fatal(err)
	}
	job, err := service.claimTranslation(ctx, now.Add(time.Second))
	if err != nil || job.Code != product.Code {
		t.Fatalf("claim: %+v %v", job, err)
	}
	deleteErr := make(chan error, 1)
	go func() { deleteErr <- service.DeleteProduct(ctx, product.Code, product.Version) }()
	finishErr := make(chan error, 1)
	go func() {
		finishErr <- service.finishTranslation(ctx, job, translationInput(product.Draft),
			map[string]string{"name_en": "Forklift", "name_ru": "Погрузчик"}, nil)
	}()
	for range 2 {
		select {
		case err := <-deleteErr:
			if err != nil && !errors.Is(err, ErrNotFound) && !errors.Is(err, ErrConflict) {
				t.Fatalf("delete: %v", err)
			}
		case err := <-finishErr:
			if err != nil {
				t.Fatalf("finish: %v", err)
			}
		case <-time.After(15 * time.Second):
			t.Fatal("delete and finishTranslation deadlocked")
		}
	}
	// 收尾：两种合法结局都接受——删除先拿到锁（产品已不存在 → NotFound），
	// 或翻译先收尾把版本推到 2（删除拿到旧版本 → Conflict，此时按新版本再删一次）。
	err = service.DeleteProduct(ctx, product.Code, product.Version)
	switch {
	case err == nil, errors.Is(err, ErrNotFound):
	case errors.Is(err, ErrConflict):
		var fresh Product
		if err := db.First(&fresh, "code = ?", product.Code).Error; err != nil {
			t.Fatalf("reload after conflict: %v", err)
		}
		if err := service.DeleteProduct(ctx, product.Code, fresh.Version); err != nil {
			t.Fatalf("delete with fresh version: %v", err)
		}
	default:
		t.Fatalf("final delete: %v", err)
	}
}

func TestCleanupMediaReportAndSkipRules(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	service := New(db, files)
	ctx := t.Context()
	now := time.Now()
	old := now.Add(-48 * time.Hour)
	// 1) 旧孤儿（24h 前创建、无人引用）：行与对象一起清。
	orphanID := "44444444-4444-4444-8444-444444444444"
	orphanURL := "https://cdn.example.test/images/portal-products/orphan.webp"
	// 2) 旧但被草稿产品引用的图：不能删。
	usedID := "55555555-5555-4555-8555-555555555555"
	usedURL := "https://cdn.example.test/images/portal-products/used.webp"
	// 3) 旧遗留行（storage_url 为空）：回填前跳过。
	legacyOld := Media{ID: "66666666-6666-4666-8666-666666666666", Type: "image/png", Content: productTestImage(t), CreatedAt: old}
	// 4) 新鲜孤儿（刚刚上传）：TTL 保护。
	freshURL := "https://cdn.example.test/images/portal-products/fresh.webp"
	rows := []Media{
		{ID: orphanID, Type: "image/webp", StorageURL: orphanURL, ByteSize: 10, CreatedAt: old},
		{ID: usedID, Type: "image/webp", StorageURL: usedURL, ByteSize: 20, CreatedAt: old},
		legacyOld,
		{ID: "77777777-7777-4777-8777-777777777777", Type: "image/webp", StorageURL: freshURL, ByteSize: 30, CreatedAt: now},
	}
	for i := range rows {
		if err := db.Create(&rows[i]).Error; err != nil {
			t.Fatal(err)
		}
	}
	fields := fieldsJSON(Fields{Category: "large-forklifts", NameZH: "在用", Cover: usedID})
	if err := db.Exec("INSERT INTO portal_products (code, draft, live, published, version) VALUES (?, ?, ?, false, 1)", "used-product", fields, fields).Error; err != nil {
		t.Fatal(err)
	}
	for _, u := range []string{orphanURL, usedURL, freshURL} {
		files.addObject(u, old)
		files.setModified(u, old)
	}
	// dry-run：只统计，不动任何东西。
	dry, err := service.CleanupMedia(ctx, CleanupOptions{Now: now})
	if err != nil {
		t.Fatal(err)
	}
	if !dry.DryRun || dry.OrphanMedia != 1 || dry.OrphanMediaBytes != 10 || dry.SkippedLegacy != 1 {
		t.Fatalf("dry-run report: %+v", dry)
	}
	if dry.OrphanMediaRowsRemoved != 0 || !files.has(orphanURL) {
		t.Fatalf("dry-run mutated state: %+v", dry)
	}
	// 写入：只删旧孤儿；在用、遗留、新鲜、未过期导入批次的都保留。
	report, err := service.CleanupMedia(ctx, CleanupOptions{Write: true, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	if report.OrphanMediaRowsRemoved != 1 || report.OrphanObjectsRemoved != 1 || report.DeleteFailures != 0 {
		t.Fatalf("write report: %+v", report)
	}
	if files.has(orphanURL) {
		t.Fatal("orphan object not deleted")
	}
	var remaining []Media
	if err := db.Order("id").Find(&remaining).Error; err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 3 {
		t.Fatalf("remaining media = %d, want 3: %+v", len(remaining), remaining)
	}
	for _, row := range remaining {
		if row.ID == orphanID {
			t.Fatal("orphan row survived cleanup")
		}
	}
}

// TestCleanupKeepsMediaOfUnexpiredImportBatch：预检批次仍在有效期时，它引用的图片不能删。
func TestCleanupKeepsMediaOfUnexpiredImportBatch(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	service := New(db, files)
	now := time.Now()
	old := now.Add(-48 * time.Hour)
	id := "88888888-8888-4888-8888-888888888888"
	url := "https://cdn.example.test/images/portal-products/batch.webp"
	if err := db.Create(&Media{ID: id, Type: "image/webp", StorageURL: url, ByteSize: 5, CreatedAt: old}).Error; err != nil {
		t.Fatal(err)
	}
	batch := importBatch{ID: "batch-1", Actor: 1, Draft: []Product{{Draft: Fields{Category: "large-forklifts", NameZH: "批次", Cover: id}}}, ExpiresAt: now.Add(10 * time.Minute)}
	if err := db.Create(&batch).Error; err != nil {
		t.Fatal(err)
	}
	files.addObject(url, old)
	files.setModified(url, old)
	report, err := service.CleanupMedia(t.Context(), CleanupOptions{Write: true, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	if report.OrphanMedia != 0 || !files.has(url) {
		t.Fatalf("unexpired batch media removed: %+v", report)
	}
	// 批次过期 24h 后：批次行被清，媒体才可回收。
	later := now.Add(ImportBatchTTL + time.Hour)
	if err := db.Model(&importBatch{}).Where("id = ?", batch.ID).Update("expires_at", now.Add(-ImportBatchTTL-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	report, err = service.CleanupMedia(t.Context(), CleanupOptions{Write: true, Now: later})
	if err != nil {
		t.Fatal(err)
	}
	if report.ExpiredBatchesRemoved != 1 || report.OrphanMediaRowsRemoved != 1 {
		t.Fatalf("expired batch cleanup: %+v", report)
	}
}

// TestCleanupKeepsRowWhenObjectDeleteFails：对象删失败回滚保留行，下一轮可重试。
func TestCleanupKeepsRowWhenObjectDeleteFails(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	files.failDelete = errors.New("r2 down")
	service := New(db, files)
	now := time.Now()
	old := now.Add(-48 * time.Hour)
	id := "99999999-9999-4999-8999-999999999999"
	url := "https://cdn.example.test/images/portal-products/stuck.webp"
	if err := db.Create(&Media{ID: id, Type: "image/webp", StorageURL: url, ByteSize: 5, CreatedAt: old}).Error; err != nil {
		t.Fatal(err)
	}
	files.addObject(url, old)
	files.setModified(url, old)
	report, err := service.CleanupMedia(t.Context(), CleanupOptions{Write: true, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	if report.DeleteFailures == 0 || report.OrphanMediaRowsRemoved != 0 {
		t.Fatalf("failure report: %+v", report)
	}
	var count int64
	if err := db.Model(&Media{}).Where("id = ?", id).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("row was removed despite object delete failure: %d %v", count, err)
	}
}

// TestCleanupPrefixSweepAbortsOnEmptyReferenceSet：引用集为空/查询失败时前缀差集整轮不删。
func TestCleanupPrefixSweepSkipsEmptyReferenceSet(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	service := New(db, files)
	now := time.Now()
	old := now.Add(-48 * time.Hour)
	strayURL := "https://cdn.example.test/images/portal-products/stray.webp"
	files.addObject(strayURL, old)
	files.setModified(strayURL, old)
	// 空引用集：RunOrphanSweep 应整轮放弃，对象保留。
	report, err := service.CleanupMedia(t.Context(), CleanupOptions{Write: true, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	if report.PrefixObjectsRemoved != 0 || !files.has(strayURL) {
		t.Fatalf("empty reference set swept objects: %+v", report)
	}
	// 库里有任意一条有 URL 的行后，前缀差集可识别并清理无主对象。
	if err := db.Create(&Media{ID: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", Type: "image/webp",
		StorageURL: "https://cdn.example.test/images/portal-products/kept.webp", ByteSize: 1, CreatedAt: now}).Error; err != nil {
		t.Fatal(err)
	}
	report, err = service.CleanupMedia(t.Context(), CleanupOptions{Write: true, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	if report.PrefixObjectsRemoved != 1 || files.has(strayURL) {
		t.Fatalf("prefix sweep did not remove stray object: %+v", report)
	}
}

// TestCleanupStopOnContextCancel：ctx 取消时不再继续删。
func TestCleanupRespectsCancelledContext(t *testing.T) {
	db := mediaTestDB(t)
	files := newFakeMediaFiles()
	service := New(db, files)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := service.CleanupMedia(ctx, CleanupOptions{Write: true, Now: time.Now()}); err == nil {
		t.Fatal("cancelled context should not report clean")
	}
}
