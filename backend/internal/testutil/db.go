// Package testutil 提供测试用内存数据库与工厂方法，避免每个测试重复搭建环境。
// 使用纯 Go 的 glebarez/sqlite 驱动，无需 CGO，适合在 Windows/Linux/macOS 本地与 CI 运行。
package testutil

import (
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"forklift-training/internal/migrate"
	"forklift-training/internal/model"
	"forklift-training/migrations"
)

// Now 返回当前时间，测试数据使用。
func Now() time.Time {
	return time.Now()
}

// applyCriticalUniqueIndexes 在 AutoMigrate 之后补跑 migrations 里的关键唯一索引 DDL（#1362）。
//
// 为什么必须在建库后补同句 DDL：偏唯一索引的 WHERE 谓词 GORM tag 表达不了，AutoMigrate 建不出
// 它们 ⇒ 「并发建号应被唯一索引兜底」这类用例过去靠「测试库没有约束」通过（真实缺陷 #14 的假绿）。
// DDL 的宿主与生产同一处（internal/migrate 的登记表，与 migrations 逐字相等到有锁），
// 这里不抄第二份；某条建不出来就直接 t.Fatalf（fail-closed：静默少一条约束正是本票要防的）。
func applyCriticalUniqueIndexes(t *testing.T, db *gorm.DB) {
	t.Helper()
	// showcase 表不在 model.AllModels() 的 AutoMigrate 面里（testutil 依赖 portalshowcase
	// 会与 portalproduct 测试形成 import 环），但登记表里的唯一索引需要宿主表。
	// 这里补一张最小表；各 showcase 测试随后 AutoMigrate 会补齐其余列。
	if err := db.Exec(`CREATE TABLE IF NOT EXISTS portal_showcases(code text PRIMARY KEY, kind text NOT NULL, draft text NOT NULL)`).Error; err != nil {
		t.Fatalf("测试库补建 showcase 索引宿主表失败: %v", err)
	}
	for _, idx := range migrate.CriticalUniqueIndexes() {
		// 有些登记表条目（如 portal_showcase_slug）的宿主表由迁移建、不在 AutoMigrate
		// 的模型集合里；测试库没有该表时跳过它，表在则仍逐条补跑、失败照旧 fail-closed。
		if !db.Migrator().HasTable(idx.Table) {
			continue
		}
		if err := db.Exec(idx.DDL).Error; err != nil {
			t.Fatalf("测试库补建关键唯一索引 %s（表 %s）失败: %v\nDDL: %s", idx.Name, idx.Table, err, idx.DDL)
		}
	}
}

// applyTutorRoleChain 在 AutoMigrate 之后补建讲师角色链（#2599 / 规格 E1）。
//
// 生产库由迁移 000061 建表 + seed 四模板 + 存量讲师挂全权角色；测试库走 AutoMigrate 不跑迁移，
// 故这里补同一件事，否则「预置角色存在」这类断言在测试环境恒红。宿主与关键唯一索引同处
// （都是「迁移在测试侧的那一半」），两侧一致性由 PG 契约测试对账。
func applyTutorRoleChain(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := migrate.EnsureTutorRoleChain(db); err != nil {
		t.Fatalf("测试库补建讲师角色链失败: %v", err)
	}
}

func applyPublicEligibilityViews(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := db.Exec(migrations.PublicEligibilityViews).Error; err != nil {
		t.Fatalf("测试库补建公开资格视图失败: %v", err)
	}
}

// NewMemoryDB 返回一个内存中的 sqlite 数据库，已 AutoMigrate 全部表 + 补建关键唯一索引。
// 每个测试用例应独立调用以获得隔离的数据库实例。
func NewMemoryDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatalf("打开内存数据库失败: %v", err)
	}
	if err := db.AutoMigrate(model.AllModels()...); err != nil {
		t.Fatalf("AutoMigrate 失败: %v", err)
	}
	applyCriticalUniqueIndexes(t, db)
	applyTutorRoleChain(t, db)
	applyPublicEligibilityViews(t, db)
	if err := db.Exec(migrations.PublicStateViews).Error; err != nil {
		t.Fatalf("测试库补建员工端公开状态视图失败: %v", err)
	}
	return db
}

// NewFileDB 返回一个临时文件 SQLite 数据库（AutoMigrate 全部表 + 补建关键唯一索引）。
// 与 NewMemoryDB 的差异：:memory: 每连接独立库、无法多连接并发，文件库支持
// goroutine 并发读写（busy_timeout 串行化写冲突），供并发场景测试使用。
// 测试结束自动关闭连接池并随 TempDir 清理。
func NewFileDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := filepath.Join(t.TempDir(), "test.db") + "?_pragma=busy_timeout(10000)"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatalf("打开文件数据库失败: %v", err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	if err := db.AutoMigrate(model.AllModels()...); err != nil {
		t.Fatalf("AutoMigrate 失败: %v", err)
	}
	applyCriticalUniqueIndexes(t, db)
	applyTutorRoleChain(t, db)
	applyPublicEligibilityViews(t, db)
	if err := db.Exec(migrations.PublicStateViews).Error; err != nil {
		t.Fatalf("测试库补建员工端公开状态视图失败: %v", err)
	}
	return db
}

// seedUIDCounter 为测试用户生成递增 uid（雪花语义仅需唯一即可）。
//
// 用 atomic 而不是裸 `++`：本包被上百个契约测试共用，其中不少带 `t.Parallel()`。
// 裸自增是「读-改-写」三步，两个并行测试交错执行会让两行拿到同一个 uid（唯一索引冲突），
// 而 `go test -race` 会直接把它判成数据竞争——#2597 的 8 个并行契约测试就撞上了这一格。
var seedUIDCounter int64 = 1000000000000000000

// nextSeedUID 取下一个测试 uid（原子自增）。
func nextSeedUID() int64 {
	return atomic.AddInt64(&seedUIDCounter, 1)
}

// SeedStudent 插入一个测试学员，返回其 ID。
// username 作为昵称；account 自动派生以保证唯一性；uid 取自递增计数器。
func SeedStudent(t *testing.T, db *gorm.DB, username, hashedPassword string) *model.HrwaiUser {
	t.Helper()
	uid := nextSeedUID()
	s := &model.HrwaiUser{
		UID:       uid,
		Account:   "acct_" + username,
		Username:  username,
		Password:  hashedPassword,
		Phone:     "test_" + username,
		Status:    1,
		CreatedAt: Now(),
	}
	if err := db.Create(s).Error; err != nil {
		t.Fatalf("插入测试学员失败: %v", err)
	}
	return s
}

// SeedAdmin 插入一个测试管理员，返回其 ID。
//
// 自 #1618 段1 起，管理员的能力由「所挂角色」回答（静态表不再回答 admin），故这里必须同时建出
// 受保护（超级管理员）角色并挂上 —— 否则每个管理端契约测试都会因能力为空而 403。
// 生产侧同一件事由迁移 000041 的 seed 完成（测试面走 SQLite AutoMigrate，不跑迁移）。
func SeedAdmin(t *testing.T, db *gorm.DB, username, hashedPassword string) *model.Admin {
	t.Helper()
	roleID, err := migrate.EnsureProtectedAdminRole(db)
	if err != nil {
		t.Fatalf("确保受保护管理角色失败: %v", err)
	}
	a := &model.Admin{
		Username:  username,
		Password:  hashedPassword,
		Name:      username,
		RoleID:    &roleID,
		CreatedAt: Now(),
	}
	if err := db.Create(a).Error; err != nil {
		t.Fatalf("插入测试管理员失败: %v", err)
	}
	return a
}

// SeedTutor 插入一个测试讲师，并挂上「全权讲师」受保护角色。
//
// 自 #2600 起讲师的能力由「所挂角色」回答（静态表不再回答 tutor），故这里必须同时建出受保护
// （全权讲师）角色并挂上 —— 否则每个讲师面契约测试都会因能力为空而 403。生产侧同一件事由
// 迁移 000061 的 seed + 回填完成（测试面走 SQLite AutoMigrate，不跑迁移）。
//
// 需要「未授权讲师」的用例用 SeedUnassignedTutor（#2600 的 fail-closed 断言就靠它）。
func SeedTutor(t *testing.T, db *gorm.DB, username, hashedPassword string) *model.Tutor {
	t.Helper()
	roleID, err := migrate.EnsureProtectedTutorRole(db)
	if err != nil {
		t.Fatalf("确保受保护讲师角色失败: %v", err)
	}
	return seedTutorWithRoleID(t, db, username, hashedPassword, &roleID)
}

// SeedUnassignedTutor 插入一个**未挂角色**的测试讲师（role_id = NULL ⇒ 能力集为空，fail closed）。
func SeedUnassignedTutor(t *testing.T, db *gorm.DB, username, hashedPassword string) *model.Tutor {
	t.Helper()
	return seedTutorWithRoleID(t, db, username, hashedPassword, nil)
}

func seedTutorWithRoleID(t *testing.T, db *gorm.DB, username, hashedPassword string, roleID *int) *model.Tutor {
	t.Helper()
	tu := &model.Tutor{
		Username:  username,
		Password:  hashedPassword,
		Name:      username,
		Status:    1,
		RoleID:    roleID,
		CreatedAt: Now(),
	}
	if err := db.Create(tu).Error; err != nil {
		t.Fatalf("插入测试导师失败: %v", err)
	}
	return tu
}

// SeedQuestion 插入一道测试题目。
func SeedQuestion(t *testing.T, db *gorm.DB, qType, content, answer string) *model.Question {
	t.Helper()
	q := &model.Question{
		Type:          qType,
		Content:       content,
		Answer:        answer,
		Status:        "published",
		CreatedByType: "tutor",
		CreatedAt:     Now(),
		UpdatedAt:     Now(),
	}
	if err := db.Create(q).Error; err != nil {
		t.Fatalf("插入测试题目失败: %v", err)
	}
	return q
}

func SeedTrainingCategory(t *testing.T, db *gorm.DB, name string) *model.TrainingCategory {
	t.Helper()
	category := &model.TrainingCategory{Name: name, Status: 1}
	if err := db.Create(category).Error; err != nil {
		t.Fatalf("插入测试培训分类失败: %v", err)
	}
	return category
}

// SeedCourse 插入一门已发布、已分类的测试课程。
func SeedCourse(t *testing.T, db *gorm.DB, name string) *model.Course {
	t.Helper()
	category := SeedTrainingCategory(t, db, name)
	c := &model.Course{
		CategoryID: &category.ID,
		Name:       name,
		Status:     1,
		CreatedAt:  Now(),
	}
	if err := db.Create(c).Error; err != nil {
		t.Fatalf("插入测试课程失败: %v", err)
	}
	return c
}

// SeedRecruiter 插入一个测试企业招聘者（邀约制，独立表）。
func SeedRecruiter(t *testing.T, db *gorm.DB, username, hashedPassword string) *model.RecruiterUser {
	t.Helper()
	r := &model.RecruiterUser{
		Username:      username,
		Password:      hashedPassword,
		CompanyName:   "测试企业-" + username,
		CreditCode:    "91310000MA" + username,
		BusinessScope: "叉车租赁与维修",
		ContactName:   "联系人-" + username,
		ContactPhone:  "1380000" + "1234",
		ContactEmail:  username + "@example.com",
		Status:        1,
		CreatedAt:     Now(),
		UpdatedAt:     Now(),
	}
	if err := db.Create(r).Error; err != nil {
		t.Fatalf("插入测试招聘者失败: %v", err)
	}
	return r
}
