/**
 * 默认配置 —— 只服务**不带 `--config` 的裸跑**（`npx jest`、`node --experimental-vm-modules ... jest`）。
 *
 * 为什么需要它（#3323，2026-12-19）：本工程目录下有约定俗成的临时验证副本 `.ci-verify/`（已在
 * `.gitignore:11` 忽略），里面常是整工程副本甚至变异矩阵（一次实测 21 份）。jest 的默认 `testMatch`
 * 会把这些副本里的 `*.test.js` 一并收录：有副本时 `--listTests` 报 8421 条，其中 7161 条来自副本；
 * 一次裸跑因此报「45 failed / 206 passed」，红的全是副本里的过期断言，真套件被淹没。
 *
 * ③ 门不受影响，也不该依赖本文件：`jest.config.unit.js` / `jest.config.behavior.js` 的 `testMatch`
 * 由 `splitSuites()` 现算，`jest.config.all.js` 锚定 `<rootDir>/utils/`，且 package.json 里每条
 * `test:*` 脚本都显式带 `--config`。**这里不设 `testMatch`、不设 `rootDir`**，保持 jest 默认语义，
 * 只把目录约定内的临时副本排除掉，避免冒出一条与 ③ 门并列的第二份套件清单（血账 #974）。
 */

module.exports = {
  testPathIgnorePatterns: ['/node_modules/', '/\\.ci-verify/'],
};
