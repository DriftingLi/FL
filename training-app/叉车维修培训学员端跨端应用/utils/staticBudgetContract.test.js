/**
 * 主包 static 体积信封 —— envelope 棘轮（#3132 落地，裁定 #3112）。
 *
 * 为什么必须机检：主包从 1,246,848 B（移动端 ADR-0071，2026-11-16）涨到 1,813,446 B，
 * 全程没有任何机制发出过声音。破线是**合起来的后果** —— 16 个各自合规的提交把 static/
 * 推高 +470,599 B，没有一次提交是「错」的，所以没有任何一次会被人拦下。
 *
 * 判据（#3112 §3）：
 *     STATIC_BUDGET_BYTES = 657140      // 2026-12-05 master 46be07cb，119 文件实测
 *     Σ bytes(static/**) ≤ STATIC_BUDGET_BYTES
 *
 * 三条口径，每条都有失败面：
 *   ① **只降不升**，且**不自动跟随回收量下调**：回收量转成 envelope 内的余量供视觉还原使用
 *      （「先腾地方、再放图」）。自动下调 = 每次回收都收紧一次，等于禁止设计稿继续落地。
 *   ② **fail-closed**：目录缺失 / 不可读 ⇒ 断言失败并打印期望绝对路径，**不许 try/catch 吞**
 *      （#3112 §4 的教训：G7a 只打读数不判红 ⇒「读不出也绿」）。
 *   ③ 失败信息打印**实测值 / 预算值 / 差额**三者，不是只丢一句 expect。
 *
 * ⚠️ 本守护是**绝对上限**，不是防回退线。因为 ② 不作下调，#3133 把 34 张下沉之后
 * （未落地，届时实测）Σ 预期降到约 478,741 B，而常量仍是 657,140 ⇒ 届时余量约 178,399 B，意味着「34 张整批搬回主包」
 * 在它眼里**刚好回到上限、照样绿**。防回退由同批的
 * `subpackageStaticRefContract.test.js` 承担 —— 两条各守一件事，不可互相替代。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
/** 真实资产目录（判据数的是**源目录**：实测与发行产物逐字节相同，#3112 §5） */
const STATIC_DIR = path.join(ROOT, 'static');

/** envelope 上限（**不是目标**）：只降不升；提高视为破线，须单独裁定 */
const STATIC_BUDGET_BYTES = 657140;

/**
 * 递归求和 static/ 下的字节数与文件数。
 *
 * **fail-closed 的实现处**：`readdirSync` / `statSync` 直接抛（ENOENT / EACCES），
 * 本函数**不 try/catch** —— 吞掉异常就等于「读不出也绿」，正是 #3112 §4 要防的形态。
 *
 * @param {string} dir 绝对路径
 * @returns {{ total: number, files: number }}
 */
function sumBytes(dir) {
  let total = 0;
  let files = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(full);
      } else if (e.isFile()) {
        total += fs.statSync(full).size;
        files += 1;
      }
    }
  };
  walk(dir);
  return { total, files };
}

/** 超预算时的可读报告：实测 / 预算 / 差额三者齐（#3112 §3 ③） */
function budgetReport(dir, budget, actual) {
  const delta = actual.total - budget;
  return [
    `static/ 超预算（envelope 棘轮）：`,
    `  期望目录 ${dir}`,
    `  实测 ${actual.total} B（${actual.files} 文件）`,
    `  预算 ${budget} B`,
    `  差额 +${delta} B`,
    '处置：只降不升 —— 回收（下沉 / 编码）后再放图；提高预算须单独裁定（#3112 §3）。',
  ].join('\n');
}

// ---------------------------------------------------------------- 测试

describe('主包 static 体积信封（envelope 棘轮，#3112 / #3132）', () => {
  // ---- 先证判据本身有效：合成样本必须走到它该走的那一边（防空跑假绿） ----
  describe('判据自证（合成目录，不碰真源）', () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = fs;
    const os = require('os');

    let tmp;
    beforeEach(() => {
      tmp = mkdtempSync(path.join(os.tmpdir(), 'static-envelope-'));
    });
    afterEach(() => {
      rmSync(tmp, { recursive: true, force: true });
    });

    it('递归求和包含子目录（只看顶层会少算）', () => {
      mkdirSync(path.join(tmp, 'icons', 'points'), { recursive: true });
      writeFileSync(path.join(tmp, 'a.png'), Buffer.alloc(10));
      writeFileSync(path.join(tmp, 'icons', 'b.png'), Buffer.alloc(20));
      writeFileSync(path.join(tmp, 'icons', 'points', 'c.png'), Buffer.alloc(30));
      expect(sumBytes(tmp)).toEqual({ total: 60, files: 3 });
    });

    it('判据是 ≤ 不是 <（恰好等于预算必须放过）', () => {
      writeFileSync(path.join(tmp, 'exact.png'), Buffer.alloc(100));
      const r = sumBytes(tmp);
      expect(r.total).toBe(100);
      // 恰好等于预算 ⇒ 差额 0、不超 ⇒ 不抛
      expect(r.total - 100).toBeLessThanOrEqual(0);
      expect(r.total > 100).toBe(false);
    });

    it('超出 1 B 即判红，且报告带实测 / 预算 / 差额三者', () => {
      writeFileSync(path.join(tmp, 'over.png'), Buffer.alloc(101));
      const r = sumBytes(tmp);
      expect(r.total > 100).toBe(true);
      const report = budgetReport(tmp, 100, r);
      expect(report).toContain('实测 101 B');
      expect(report).toContain('预算 100 B');
      expect(report).toContain('差额 +1 B');
    });

    it('目录缺失 ⇒ 抛错而不是返回 0（fail-closed，不许吞）', () => {
      const missing = path.join(tmp, 'not-there');
      expect(fs.existsSync(missing)).toBe(false);
      expect(() => sumBytes(missing)).toThrow();
    });
  });

  // ---- 再对真实目录断言：本票交付判据 ----
  describe('真实 static/ 在预算内', () => {
    it('目录缺失 / 不可读时判红并打印期望绝对路径（fail-closed）', () => {
      // 用**真实路径的兄弟名**造缺失态：确保打印的是 STATIC_DIR 那个绝对路径形态
      const probe = path.join(STATIC_DIR, '__envelope_probe_missing__');
      expect(fs.existsSync(probe)).toBe(false);

      let err = null;
      try {
        sumBytes(probe);
      } catch (e) {
        err = e;
      }
      // 不许 try/catch 吞 ⇒ 必须真的抛
      expect(err).not.toBeNull();
      expect(err.message).toContain(probe); // 打印期望的绝对路径
    });

    it('扫描面有效（防 walker 静默失效）', () => {
      const r = sumBytes(STATIC_DIR);
      // 不钉 119：34 张下沉（#3133）之后就是 85 张，钉死会让搬迁当场转红。
      // 但必须 ≥1 —— 0 个文件多半是目录搬空或 walker 失效。
      expect(r.files).toBeGreaterThan(0);
    });

    it(`Σ bytes(static/**) ≤ ${STATIC_BUDGET_BYTES} B（只降不升）`, () => {
      const actual = sumBytes(STATIC_DIR);
      if (actual.total > STATIC_BUDGET_BYTES) {
        throw new Error(budgetReport(STATIC_DIR, STATIC_BUDGET_BYTES, actual));
      }
      expect(actual.total).toBeLessThanOrEqual(STATIC_BUDGET_BYTES);
    });
  });
});
