> 本文件是移动端 `AGENTS.md`「开发内循环（移动端 UI 迭代）」的按需层全文，也承接原常驻的「三层节奏与两个入口」、时间账、反模式与判读纪律（#1509；ADR-0087）。Qoder 托管 worktree 的使用边界在本文维护。实测数字、时间账与坑位叙述在这里；**引用请写小节名，不引行号**。
>
> **2026-11-05（#2320）：② 微信开发者工具门整体退役。** 本文件凡讲 ② 必跑、② 截图取证的段落均已成历史账；日常 PR 不再跑 ②。运行时兜底是发版前真机冒烟（ADR-0043）与 ③ 两腿。

# 开发内循环与工作树边界（按需层）

## 什么时候读哪节（按票只读，别整读）

| 你要做什么 | 读哪节 |
| --- | --- |
| 改代码，想知道何时编译 / 真运行 / 提交 | 三层节奏与两个入口 |
| 判断这次慢不慢、值不值得等 | 时间账与三样慢 |
| 想省一次门的时间 | 成本账反模式 |
| 这次该跑哪一档编译 | 编译档位 |
| 跑全量 ③ 门、取结果行 | 全量 ③ 门落盘与入口 |
| 判断「这次到底要不要跑全量门」 | 全量 ③ 门该不该跑 |
| 收口前只跑受影响的行为套件 | 本地收口走行为腿子集 |
| 门在跑 / 跑完 / 跑红，怎么读数 | agent 判读纪律 |
| 测试里 spawn pwsh 出中文乱码 | 测试探针 spawn pwsh 时的中文编码 |
| 手工把命令输出重定向成日志 | 手工重定向：别用 shell `>` 抄控制台流 |
| 连真机无线调试 | 真机无线调试入口 |
| 建树 / 删树 / 会话常驻 | 工作树与会话坑位原文 |
| 改完 UI 要写页面观测 | 页面观测三档：PASS / FAIL / BLOCKED |
| 改完样式要一行结论 | 样式内循环 |
| 改完 UI 要和原型并排看 | 像素对照内循环 |

## 三层节奏与两个入口（执行单「开发内循环（移动端 UI 迭代）」的按需全文）

**两个入口**：`npm run hx:compile-only`（`scripts/hx-run.ps1 -CompileOnly`，**仅编译**，只拿诊断不推设备）与 `npm run hx:run`（真运行；**不重装基座**——基座只装一次，到没到设备看设备侧事实相对基线前进，不看前台是不是基座）。`--compile` 语义坑位见本文件「`--compile` 语义坑位（血账 #917）」；时间账见「时间账与三样慢」。

**按阶段走，不按固定节拍反复重跑**：

- **内循环**：改代码时按需用 `npm run hx:compile-only` 拿编译期诊断。
- **中循环**：每个完整主题做完时——目标端真实页面确认交互、`npm run test:unit:changed`、`npm run build:kotlin-all`、一次提交。
- **外循环**：提 PR 前按移动端 `AGENTS.md` 八步的第 2–4 步完成必要检查与构建。

三层本身**都不是门**；哪些场景免跑、跑哪条腿见下文「成本账反模式」与「全量 ③ 门该不该跑」。

**一个视觉主题一个 commit**——别把色值微调与结构删除压同一提交（反例 `56d0fe3`）。

跑完 HBuilderX 步骤先 `git status`：`manifest.json` 的 appid 会被回写置空、`pages.json` 会被写入启动页 `condition`——本地开发配置、禁止提交。

## 时间账与三样慢（原文，2026-09-13 实测，多次取数）

| 项 | 实测 |
| --- | --- |
| 基座 APK | 95.7 MB，**只装一次** |
| 增量编译 | 205–261 s；冷启 HBuilderX 首轮 610 s |
| ④a 全量编译热缓存（`-Clean:$false`） | 257 s（2026-09-14 读数，未复测；移动端 ADR-0046 D2 档依据） |
| 推送 + 启动 | 15–21 s |
| 一轮真运行合计 | 236–287 s（编译 + 推送启动） |
| 全量编译 | 945 s；复跑 966 s |
| 忙等 / 部署停滞 | 120 s / 300 s |

慢通常不是单点，而是三样叠加：**返工**（编译期该发现的错拖到真机）、**排队**（别的会话占着锁）、**卡死**（主程序无响应）。所以先看现场再决定等不等，别把「慢」直接当「卡死」。

**无变更重跑**：`Test-HxNoopRerun` 在上一轮已部署成功且 HEAD / 工作树都没变时秒级 `exit 2`，不白等一轮。确实要重跑（重启 App / 重拍截图）加 `-Force`；新增未跟踪文件、清空 `www` 后也走 `-Force`（ADR-0047）。

## PR 面一次取锁串两门（#2112 落地；② 已于 #2320 退役）

`npm run gates:pr` 现在只跑 ④c，`mp=skipped`；日常直接 `npm run build:kotlin-all`，不必为凑证据多跑一次门。结果行 `PR_GATES` 里的 `locks=1` 表示整轮只取一次锁，子步骤通过 `HX_LOCK_OWNER` 继承，不重复排队。

## 真运行会话常驻与收口（原文，2026-09-13 实测）

`hx:run` / `dev:finish` 发起的真运行会话会**常驻**，HBuilderX 5.23 没有可用的 `cli project close`。**不要手工 kill**：下一次 launch 会顶掉旧会话；删树 / 改名前先想清楚这个目录本轮还要不要用，持锁者可能不止 `cli.exe`。

## 三条原因的实测原文（2026-09-28 立）

1. **点父段 worktree 让 ③ 假绿**：`…\.wt-1144` 下 `npm run test:unit` 报 `No tests found … 0 matches`，`jest --listTests` 空输出且 exit 0；对照 `…\wt-1144` 97 个套件。根因是 jest-util 的 `replacePathSepForGlob` 不转换点段前的反斜杠。建树只走 `scripts/new-worktree.ps1`。
2. **改名代价**：worktree 改名要 `git worktree move` 重来，期间锁、junction 与 IDE 状态都会失效。
3. **删树会一并删掉 gitignored 产物**：`git worktree remove` 会连 `.ci-verify/` `.scratch/` 一起删；删树前把还要用的产物拷出或入仓。

初始化统一走 `scripts/wt-bootstrap.ps1`（共享 `node_modules` + 路径机检）；Qoder 宿主配置的边界见下节。

## Qoder 托管 worktree 的使用边界（2026-09-28 立）

**移动端交付不用 Qoder 托管树。** 三条实测原因（不是偏好）：

1. **③ 门在宿主树里静默假绿，且落点不可配置。** 宿主落点 `<userHome>/.qoder/worktree/…` 父段带点，正踩 #1144 的 jest-util glob 缺陷。实测同一内容只差父段名：点父段 `--listTests` **0 套件**、无点父段 **141 套件**，0 那次 **exit 0、不报错**。CI 的 ubuntu 不受影响，但本地反馈环失效；而把宿主树里的假绿抄进 PR 正文可能通过校验。
2. **HBuilderX 唯一项目名的代价不是宿主树专属。** 取证时常把项目目录改成唯一名；真正的代价是「改回来会被锁卡住」，闸门树同样有。这不构成不用宿主树的理由，第 1 条才是。
3. **树会被自动回收。** `worktreeMaxCount` 超限即删最旧，包括别的编辑器正开着的那棵。现值读 `%APPDATA%\Qoder\SharedClientCache\cache\app-config.json` 的 `worktreeMaxCount` 键，别冻结数字。`git worktree remove` 还会删 gitignored 的 `.ci-verify/` 原始判据输入，删了不可复算。

**回退与复用的边界**：宿主树是普通 git worktree，提交并推了分支就能回退；任何编辑器或命令行 `cd` 进去都能接着干，`git worktree list` 列得出它。反过来，没提交的改动与 gitignored 证据，树没了就没了。进树第一件事是建分支、尽早推 origin；判据输入当场拷到树外或直接入 `docs/verification/<模块>/<PR号>/`。

**初始化单一真源**：`pwsh training-app/叉车维修培训学员端跨端应用/scripts/wt-bootstrap.ps1`（主树位置由 `git rev-parse --git-common-dir` 反推，不依赖工具私有变量）。宿主「本地任务的 Worktree 配置」框必须且只能填这一行调用，填逻辑就是第二真源。宿主现值本仓不校验，要读回 `%APPDATA%\Qoder\logs\<run>\questWindow\renderer.log` 的 `worktreeSetup` 键与这行比对；别把「应该已填」当已填。

## 成本账反模式（2026-10-03 立）

- **sha 无害前进别重跑整道门**：先 `git diff --name-only <旧证据 sha> <head>`；只动了图片 / 文档 / 别的栈，不重跑 ④c。
- **② 失败后不带 `-SkipBuild` 重试**（历史）：② 已退役；当年产物没变时重试仍会重新 publish，白烧 2–26 分钟。现在产物指纹自动跳过，`build=skipped(fingerprint)` 也算编译过。
- **别在冷树上直接跑满门**：冷树构建预算 900 s；publish 产物约 215–245 s；整轮 ② 约 519 s。健康空洞约 90 s，`-PublishSettleGraceSeconds=120` 用来区分「还在写」与「真卡死」。
- **同一 head 不重跑已绿档**；旧 sha 的读数不得挂到新 head 上。

## 反模式（逐条禁）

以下每条都禁止：真机验本该编译期红的事 · 每次微调都全量重编译 + 全量门 + 提交 · kill `cli` 或 HBuilderX · 拿仿真机当热刷新 · 跑完不查工作树 · B 档探针迭代期加 `-Close` · 凭交接文档跳过方法全文 · 长任务轮询日志。

## 编译档位：按改动面选（2026-12-03 #3076 立）

| 改动面 | 跑什么 | 说明 |
| --- | --- | --- |
| 只改测试 / 注释 / `*.md` | `npm run test:unit:changed` | 不编译 |
| `.uts` 判据、逻辑 | `npm run hx:compile-only` | 拿编译期诊断，不推设备 |
| 模板 / 样式 / 三份 json / 新增页 | `compile-only`；命中三份 json 再加 `build:compile` | 命中全量编译**必须清缓存**，否则产物没更新还报成功 |
| 同一 head 已跑过某档 | 不重跑 | 读数可复用，但必须同 sha |
| 真机视觉 / 交互 | `npm run hx:run` 或 `dev:finish` | 编译成功 ≠ 页面验证成功 |

## 全量 ③ 门落盘与入口（#1546 落地 · #1556 登记指针）

```pwsh
npm run test:unit:gate        # = dev-finish.ps1 -UnitGate，两腿：test:unit + test:behavior
```

两腿都跑完才退出，退出码取**先红者**（一条腿红不掐掉另一条腿的判读信息，与 CI 的 `fail-fast: false` 同一取舍）；产物固定落 `.ci-verify/test-unit.log` / `.ci-verify/test-behavior.log`，红跑另留 `*-failure.txt`。结果行：

```text
TEST_UNIT_RESULT exit=… suites=… suitesFailed=… tests=… testsFailed=… time=… wall=… log=… head=… dirty=…
TEST_BEHAVIOR_RESULT exit=… suites=… suitesFailed=… tests=… testsFailed=… time=… wall=… log=… head=… dirty=…
```

- `exit=` 是**唯一判据**；`wall=` 是墙钟秒，`head=` 是提交，`dirty=` 是整棵树。
- 读到 `?` 表示该字段没读到，不当作 0 或绿。
- 2026-11-08 现测两腿结果：unit `wall=27s`、behavior `wall=851s`，两腿总耗时 `wall=879s`；套件数现测，不写死在文档或断言里。

## 全量 ③ 门该不该跑（C2 四档判据，2026-10-05 立 · #1556）

本机**不跑**全量两腿时，按下表选「引用哪次读数」：

| 档 | 场景 | 处置 |
| --- | --- | --- |
| C2a | 只改文档，且与契约测试射程无交集，且本次会话问的是「快速结论」 | 不跑，引用最近一次同 head 读数；没有就不写绿 |
| C2b | 只动 git 状态 / 建树 / 工作树 | 用 `git diff` 判定是否碰运行时面；没碰就引用 |
| C2c | 完全没动 | 引用最近读数，注明 sha |
| C2d | 只动别的栈（Web / 后端） | 不跑移动端全量 |

判据输入是 `Get-DetectLevel` 与 `Get-ContractTestPattern`，不是感觉。CI 对 `training-app/**` 的每个分支都跑 `mobile-test`（md-only 也跑）；本机不跑只换「结论来源」，不等于免测。

## 行为腿长跑的环境性死亡与拼接读数（2026-10-24 立）

2026-11-26 复测：三种启动写法都跑不完两腿（隐藏窗口 26 分钟无心跳、重定向在 i=65/66 报 `cmd.exe … 参数错误`、最小化真控制台停在 i=1）。**本机默认不追全量**，读数交 CI `ci-summary`；单套件直跑仍有效。这是当前 Windows 环境与执行方式的实测，不泛化为所有开发机。

## agent 判读纪律（慢≠卡死 / 机检行 / 重跑半径）（#1656，2026-10-14 立）

- **进上下文的只有结果行**：别整段贴日志；失败时贴 `TEST_*_RESULT` / `STYLE_LOOP` 结果行 + 一行错误原因。
- **慢≠卡死**：先看心跳与预期时长；`HX_BUSY wait=`、`wall=`、`exit=` 三个读数足够判断是在跑、排队还是死了。
- **刷屏≠失败**：只认 `exit` 与结果行，不认「最后一行看起来像报错」。
- **红≠重跑整门**：先按单套件重跑定位（`-t` / 直接跑该套件），确认 flake 后再重跑整门。

### 三类误判，各一条判据

| 误判 | 判据 |
| --- | --- |
| 「跑了两分钟没输出 = 卡死」 | 看心跳 / `HX_BUSY` 行；无心跳且超过预期时长才算卡死 |
| 「最后一行是红的 = 这轮失败」 | 只看 `exit=`；日志尾部可能只是子步骤的 warning |
| 「红了一定是 flake」 | 同 head 单套件重跑一次；仍红就是真红，别改判 |

### ③ 门的出口：两腿 × 入口与结果行（gate / local / changed 三档）

| 入口 | 结果行 | 用途 |
| --- | --- | --- |
| `npm run test:unit:gate` | `TEST_UNIT_RESULT` / `TEST_BEHAVIOR_RESULT` | 全量两腿，CI/收口 |
| `test:unit:gate:local` | 同上 + `local` | 本机快路径 |
| `npm run test:unit:changed` | `TEST_UNIT_CHANGED_RESULT` / `TEST_BEHAVIOR_CHANGED_RESULT` | 收口子集，不是门 |

### 本地收口走行为腿子集（#2034 立，ADR-0046 步骤 3 的唯一入口）

`npm run test:unit:changed` = 接线全量 + 行为**受影响子集**。子集边界由 `behavior-suite-deps.mjs` 算，reason 边只认：`direct:` / `import-closure:` / `dir:` / `bprime-always:` / 兜底 `gate-script:` / `suite-set:` / `page-set:`。必须带 `-i` 串行；空结果或算不出 = **非绿**，不许贴评论冒充验收。

### ② 门的 env-blocked：三分语义与处置（历史账；② 已于 #2320 退役）

`env-blocked` 只表示环境不可用，不等于代码红；当年按「重试 / 换设备 / 记 BLOCKED」三分处置。② 退役后本小节只作历史参考，不再指导日常 PR。

### 这一节不装什么

不装门脚本细节、不装新判据、不复制 ADR 数字表。门脚本的字段、重试、锁与退出码住脚本与 ADR-0036；本节只负责冷启动时读得懂现场。**改判据请改脚本，别在本节加叙述。**

## 测试探针 spawn pwsh 时的中文编码（#2254，2026-11-04 立）

**一句话**：测试里 `execFileSync` 起 `pwsh`，脚本体必须走 `utils/probeSpawn.js` 的 `encodeCommand()` / `withUtf8Discipline()` 前置两行自律行，否则本机 cp936 字节会被 `{encoding:'utf8'}` 误读成 U+FFFD，在 jest 把结果写出去之前就烤进机检行（#2139 台账 #27 的 B2 类型，不可逆）。

- **为什么漏得掉**：`execFileSync(..., {encoding:'utf8'})` 只是「按 UTF-8 解码」，**不改变子进程吐什么字节**。子进程按控制台码页（本机 cp936）吐中文 ⇒ 父进程照 UTF-8 读 ⇒ 乱码。两行自律行是唯一解：`try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }` + `$OutputEncoding = [System.Text.Encoding]::UTF8`。
- **三种形态各归各的**：`-EncodedCommand` 用 `encodeCommand(body)`；`-Command` 用 `withUtf8Discipline(body)`；`-File` 形态**工具不收**（脚本体在 `scripts/` 侧）⇒ 去被调脚本**顶部**（花括号 depth==0）补钉。
- **`execFileSync` 必须留在测试文件自身**：③ 门按文件有无代码级执行调用判腿，把它搬进工具会让用它的测试退化成接线守护，`utils/guardClassification.test.js` 当场转红。工具只提供「脚本体构造」与选项常量。

### 补钉补不了的那一半：参数绑定期

`-File` 方式在脚本顶钉 `[Console]::OutputEncoding` 已覆盖输出期；但参数绑定发生在脚本执行前，绑定失败时的乱码要在**调用边界**钉码页。判据：`node .github/scripts/check-evidence-encoding.mjs --root <树> --since <ISO>`，只对本次新产物判红。

## 手工重定向：别用 shell `>` 抄控制台流（#2234，2026-11-08 立）

`cmd` / bash 的 `>` / `tee` 会把 UTF-16 / GBK 混进日志，中文与 emoji 直接损坏。要留证据就用 PowerShell：

```pwsh
& <命令> *>&1 | Out-File -FilePath <路径> -Encoding utf8
```

门日志由脚本自己写 `.ci-verify/*.log`，不要在外面再包一层重定向。

## ② 贴证前两核（#1845 实证，2026-10-24 立；② 已于 #2320 退役）

历史：贴 ② 证据前要核「产物是不是这一轮的」与「截图是不是这个页面」。② 退役后不再需要；PR 证据只留 ④ 等仍存门的读数行。

## 真机无线调试入口（#1564，2026-10-07 落地）

```pwsh
npm run connect:device                  # 每次重新发现并连接
npm run connect:device -- -Action watch # 持续守护
npm run connect:device -- -Action stop  # 停止守护
```

- mDNS 广播的旧端口每次现测，不能复用上一轮的值。
- 连上后跑 `adb -s <serial> shell echo ok`，返回 `ok` 才算通。
- **绝不 `adb kill-server`**：会踢掉别的会话与设备授权。
- `WIRELESS_DEBUG` 行只是过程信息，不是证据。

## 工作树与会话坑位原文

- **点父段**：目录名以 `.` 开头会让 jest `--listTests` 静默 0 套件；建树只走闸门。
- **HBuilderX 唯一项目名**：同一项目目录被两个会话同时打开时，CLI 会派发到错误的窗口；项目名保持唯一。
- **真运行常驻**：会话不退出是正常态，下一次 launch 顶掉旧会话，别 kill。
- **删树顺序**：先确认 PR 已合并、产物已拷出，再 `remove-worktree.ps1`；持锁时先等下一位 launch。

## `--compile` 语义坑位（血账 #917，原文）

`--compile` 的官方语义是「**仅编译，不运行、不安装**」，不是「编译并部署」。它只允许出现在 `scripts/compile-check.ps1` 与 `scripts/hx-run.ps1 -CompileOnly` 两条路径；真运行 / 部署路径看到 `--compile` 就是 bug。判断「到没到设备」看设备侧事实相对基线前进，别以前台是不是基座为依据。

## 页面观测三档：PASS / FAIL / BLOCKED（2026-11-26 立，M1）

**观测 ≠ 编译 ≠ 测试。** 三件各答一个不同的问题：编译答「代码能不能过编译期」，测试答「抽出的逻辑对不对」，页面观测答「**在目标运行环境里，人看见的和人操作到的，是不是要的那个**」。前者不能证明后者——#2804 就是拿 ④ 编译证据合并了一个「真机上选中态静默失效」的修复。

**运行环境三档（2026-11-26 修正：页面观测不是只有 ADB 真机一条路）**

| 档 | 怎么跑 | 能证明什么 | 不能证明什么 |
| --- | --- | --- | --- |
| **A 真机 / 仿真机（android）** | `npm run hx:run`：`HX_RUN mode=` 不是 `compile-only`，且部署判定（设备侧目录 mtime）前进 | 真机上的页面与交互 | —— |
| **B 微信小程序运行时** | 微信开发者工具 + `miniprogram-automator`：`pwsh scripts/mp-observe.ps1 -Project <abs>\unpackage\dist\build\mp-weixin [-Probe <探针.cjs>] [-Screenshot <png>]`（装依赖/启会话/等端口/轮询页面就绪/还原窗口/取证/收尾收进一条命令，只读 `MP_OBSERVE_RESULT` 一行）。**路径是 `dist\build\mp-weixin`，不是 `dist\dev\mp-weixin`**（2026-12-07 #3137 实测：`-CompileOnly` 流程不产出 dev 目录，`dist/dev` 下只有 `.sourcemap`/`.tsc`/`.uvue` 加一份可能是几周前的旧 `mp-weixin`；照旧产物观测等于验旧代码）⇒ 观测前先 `npm run build:mp-weixin-buildonly` 拿 build 产物→ 探针里 `mp.evaluate` 读页面/组件状态、派发组件内事件、`mp.screenshot` | **逻辑与渲染在 mp-weixin 运行时成立**（含自定义组件内部状态与事件链路，页面选择器进不去的地方它进得去） | **不证明真机成立**——能力面仍走 ADR-0043 发版冒烟 |
| **C 其他已声明环境**（H5 预览等） | 按该环境自己的入口 | 只证明那个环境 | 浏览器里的 DOM 测量 ≠ 运行时页面（#2825 的教训） |

**`PASS`** 要同时满足：① 真的运行在 A / B / C **某一档**，且正文写明是哪一档；② **看着的那一页就是要改的那一页**（A 档看设备前台页面，B 档看 `currentPage().path`）；③ 文字写清「环境 + 页面 + 看的是什么」；④ **交互类必须实操**——A 档点进去、退出来、切状态、再返回；B 档用 `mp.evaluate` 派发组件内事件并**读回组件内状态**（短名先 dump，别猜），且留一个阳性对照。只看了静态一帧就写「交互正常」= 假 PASS。

**B 档开工前先读方法全文**（[`docs/design/20261120-小程序端自动化取证方法（miniprogram-automator）.md`](../../docs/design/20261120-小程序端自动化取证方法（miniprogram-automator）.md)）：读完的标准是**能说出下面三条**，说不出就是没读、别急着写探针（#3077 实测：跳过这步会在短名上反复试错，42 次观测里 17 次白跑）。

**交接文档必须把这一行抄进「B 档开工前置」一节**（#3073 实测代价）：#3073 的交接文档把方法文档塞进「踩过的坑」第 3 条句尾、还自造了一句错误的 `$children → 组件实例 → 调方法` 机制描述，接手会话照着写探针，第一版直接死路；全程没读过正本。写法要求：**开工前置独立成节，第一行给方法文档全路径 + 上面这个「读完标准」，命令放其下**，不要散在坑位列表里。

1. **`page.$()` 进不了自定义组件**：它的选择器只覆盖页面作用域，组件内部节点与事件对它不可见 ⇒ 走 `getCurrentPages()` 末页 `$vm.$children` 拿组件实例，再读 `$scope.data`。
2. **handler 挂在 `$scope.data` 的短名上，且短名随每次构建变**：`bind*` 属性指向短名（如 `R` → `e13_b6`），重新 publish 一次 mp-weixin 就重新编号 ⇒ 探针里**禁止硬编码短名**，一律先 dump `Object.keys($scope.data)` 再按 `bind*` 的值解引用；组件 props 面（`$props`）不参与压缩，优先从那里读。
3. **build 产物 storage 为空**：先 `wx.login` 换 token 写回 storage（方法文档「登录态」段），否则页面落回登录页、`currentPath` 对不上。

**重观测判据**（省掉不必要的重构建）：观测 PASS 之后再改的代码，落在「注释 / 纯测试 / 不影响该页面渲染与事件链」三档内 ⇒ 不触发重观测；落在「模板 / 样式 / 状态 / 事件」任一档 ⇒ **必须重出产物重观测**（一次 publish 约 3 分钟，别为一行注释付这笔钱）。

**探针两条实测契约（#3137）**：① `ctx.screenshot` 是**输出路径字符串不是函数**（写成 `ctx.screenshot(name)` 直接 TypeError）；② **每次 automator 调用都要单独包容错** —— runner 只对整段 probe 包一个 try/catch，一处超时就把整轮判 `probe-failed`、已拿到的读数全废（两版探针各白付 224 s / 183 s）。骨架 `scripts/probe-template.cjs` 已内置 `guard(out, name, fn)`。

**探针两条选择器/取样式硬事实（2026-12-12，#3241/#3243 复跑实测）**：① automator 0.13.0 的 Element **只认 tag 选择器**——`page.$('view')` / `page.$('text')` 取得到，`page.$('.class')` 一律 `NOT_FOUND`、`page.$$('.class')` 恒为 0（同一时刻 tag 有 ⇒ 不是页面没渲染）；② `wx.createSelectorQuery().fields({ computedStyle })` 经 `mp.evaluate` 必报 `An object could not be cloned`（返回值必须可结构化克隆）。⇒ 读字号一律 `page.$$('text')` 遍历 + `el.style('font-size')`，实现在 `scripts/mp-observe-readers.cjs`（`readTextFonts` / `readDeviceInfo`，runner 内置探针与 `probe-template.cjs` 共用）；多档字号**只能人工在工具栏切机型**（CDP `Emulation` 域不支持），每档跑一次并带上 `readDeviceInfo()` 的 windowWidth。

**B 档其余要点**：devtools 窗口**不能最小化**（否则 connect 成功但 `systemInfo` / `currentPage` 全超时）；`√ auto` 之后 AppService 还要 ~30s 才响应；`--auto-port` 未必生效，连不上先 `netstat -ano | findstr :<port>` 看真实监听端口；automator 装**仓外固定目录**（`%LOCALAPPDATA%\fl-mpautomator`，pin `0.13.0`；已存在且版本相同就零安装）、不进 `package.json`；探活与取证写在**同一个进程**（#2771，`mp-observe-runner.cjs` 就是那个进程）；短名随构建/基础库变，先 dump `Object.keys($scope.data)` 再调。本机实测（2026-11-26，automator 0.13.0）：`connect` 30ms，`disconnect` 后可重连（40ms）——#2771 记过相反现象，别依赖重连，按同进程取证写。

**单实例纪律（2026-12-17 用户裁定，Q3=B）**：开工前先探测同一项目的 devtools 窗口。已有 1 个 ⇒ 复用它，不新开第二个、不 kill 用户实例、不用 CUA 抢前台；≥2 个同项目窗口 ⇒ 停（`mp-observe.ps1` 报 `reason=multiple-devtools-windows`），人工只留一个再跑。切字号只切已打开窗口的工具栏；没有项目窗口才让 `cli auto` 打开。`mp-observe.ps1` 在产物校验后、`cli auto` 前做这条预检，结果行多一个 `devtools=reuse|launch`。

**迭代期别加 `-Close`**（#3073 retro，2026-12-04）：`-Close` 是**收尾**语义（关掉项目窗口），下一次调用就得冷启动重新编译。实测同批 22 次取证：带 `-Close` 的 14 次共 1020 s（均值 **73 s**），不带的 6 次共 53 s（均值 **9 s**，端口热复用）——白付约 14 min。**只有这一轮观测做完、要拆树或换票时才加。** 脚本现在会在带 `-Close` 时打一行提醒、在端口复用时打出行用读数。

**整轮看门狗 `-WatchdogSeconds`（默认 600 s）**：`-ReadyTimeout` 与 runner 超时都只是**某一段**的上限，叠起来没有上界——#3073 有一次跑了 **3289 s** 才被外部 kill，期间开发者工具与自动化端口一直被占着，后续观测全撞在它的阴影里。现在每段开头检查总时限，到点写 `reason=watchdog-<阶段>` 收尾并释放互斥量；runner 段还会被压到剩余预算内跑。

**探针骨架已入仓**：`scripts/probe-template.cjs`。不写模板直接从零起探针 = 每票重踩同样三个坑（#3073 一票写了 22 个探针、17 次重写）。复制到 `.ci-verify/probe-<票号>.cjs` 改 `module.exports` 那一节即可；骨架里的 `getPageVm` / `findChildIndex` / `dumpHandlers` / `readScope` / `rectInComponent` 就是上述三条硬约束的落点。

**等后台任务别轮询**：`mp-observe.ps1` 这类长任务用受管后台任务启动后，取结果用 `job_output({wait:true})`；`for + Start-Sleep` 轮询日志 #3073 用了 25 次、合计 **16.8 min**（最长一次 241 s）。

**`FAIL`**：看到了不对（布局错位、样式没生效、点按无响应、白屏/崩溃、返回后状态错），写清「页面 + 操作路径 + 现象 + 预期」。红就是红，别改口径成「已知限制」。

**`BLOCKED`**：A / B / C 三档都不可用（没有设备也没有小程序运行时、锁被长期占用、或要用 `style:loop` 但本机尚无真实运行记录）——写 `页面观测：BLOCKED（<什么挡住了>）`。三条硬线：**BLOCKED ≠ PASS**；**不许用编译结果或单测替代页面段**；**未观测的 UI 改动不得由开发 Agent 自宣整体验收通过、也不得自行接受风险**（接受风险只有人能做，且要在正文里写「已接受未验证风险」并点名门）。

**取证口径**：日常不要求截图、图不作验收证据（#2320）；要留就留**读数行与操作步骤**（设备序列号、页面路径、点了什么、看到了什么），截图只作那一帧的旁证、不能证明交互。**页面段里不许出现 ④ 编译行**——它是编译段的，抄过来就是拿编译冒充观测。**但人验门要求把 1 张 `mp.screenshot` 发用户看：不作证据 ≠ 不给用户看。**

**2026-12-01 补记：② 退役禁的是自动化验收门，不是「不许开微信开发者工具」。** 日常禁的只有两件——为 PR 判绿跑 ② 门、为凑证据跑自动截图；**不禁**手动打开微信开发者工具在模拟器里看页面。mp-weixin 的 UI 改动仍按本节 **B 档** 取证（`cli.bat auto` → `connect` → `mp.evaluate`，判据见上）；自动化端点（`--auto-port` / WSS）只服务于 B 档取证，**不再作任何门的就绪判据**。人要亲自确认页面时的「手动开工具、点进去看」属本节『人工验收四态』，不是 ② 门；截图仍按『取证口径』——按需一张、不作证据。

**人工验收四态（2026-11-26 立，用户要求；Agent 自己不能写「通过」）**

| 状态 | 谁写 | 含义与下一步 |
| --- | --- | --- |
| `页面观测：PASS` | 开发 Agent | 已在目标运行端实际运行、观测（交互类已实操），并留读数行；随后发 1 张 `mp.screenshot` + 读数给用户，**停轮**（Q1=A） |
| `人工验收：待确认` | 开发 Agent | 已呈现给用户（1 张 `mp.screenshot` + 读数），等判断；**停在会话里，不 commit/push、不开 PR**。UI 可见面（布局 / 间距 / 颜色 / 文案 / 交互可见结果）默认停在这一态 |
| `人工验收：通过` | **只有用户** | 用户确认符合预期 ⇒ agent 可写 `人工验收：通过（用户 <日期> <时间> 会话确认）`，然后才 commit/push；agent 只记录，不代判 |
| `人工验收：退回` | **只有用户** | 用户指出问题 ⇒ 改完**重新观测**，从「页面观测：PASS」重来，不是从「通过」补一句；不 commit/push |

**人验门（2026-12-17 用户裁定，Q1=A）**：页面观测 PASS 后先发 1 张 `mp.screenshot` + 读数，**停轮**等用户明确「通过」；未通过不 commit/push、不开 PR。通过后页面段写 `人工验收：通过（用户 <日期> <时间> 会话确认）`。旧口径的 `待确认` 只表示「已呈现、等判断」，不是 PR 可开的信号。

**截图是可选呈现物**（2026-11-26 用户裁定）：不是每个 PR 的必备材料、不作机器验收证据、不进任何自动化门禁；**但人验门要求发 1 张给用户看**。一次改动最多一张关键页，够人看就行（实测 `mp.screenshot` 461×997 px、约 70–85 KB，正文与间距可读）。**B 档呈现物只走 `mp.screenshot`**；CUA / 系统截图 / 原生抓窗口抓不到模拟器渲染层，一律不用；抓不到就写 `BLOCKED`。

**目标运行端**：本次改动实际要交付并验证的平台（android 真机 / mp-weixin 运行时 / H5 等）。**按改动涉及的运行端选对应环境，不得用一个平台的观测结果代替另一个平台的验证**——只能在 B 档验的改动，就写「PASS(B，非真机)」，不要写成「真机通过」。

**观测与代码状态绑定（2026-11-27 立）**：`页面观测：PASS` 对应的是**观测那一刻的代码状态**。观测 PASS 之后，若又改了会影响该页面、其组件状态或交互的代码，必须对**最终版本**重新观测、更新读数行与状态；与本次观测无关的改动（无关文件 / 无关模块）不触发重复观测。

硬线：Agent 不得自写「通过」、不得把「待确认」当通过去合并；**没有 UI 可见面的 PR（纯文档 / 脚本 / 测试）不适用本表**，页面段写「无 UI 可见面」即可。**本机现状（2026-11-26 实测，写在这里避免下一轮重犯）**：`adb devices` **无设备** ⇒ **A 档不可用**，非 `-CompileOnly` 的 `hx:run` 会先撞设备判定、直接 exit 2（走不到锁）。**B 档可用**（实测：`connect` 30ms → `currentPage().path=pages/dashboard/dashboard`、`$vm.$children` 4 个实例、`$scope.data` 42 键、`mp.screenshot` 落地 198 KB）；所以「没接手机」不等于页面观测 BLOCKED——先走 B 档，别直接写 `BLOCKED`。`style:loop` 在 `.ci-verify` 里零真实运行记录，先跑一次 `-DryRun` 验脚本、真跑属 A 档（要设备）。

## 样式内循环：一条命令、一行结论

```pwsh
npm run style:loop -- -Device <serial> -Pages <页面>
```

一行结论 `STYLE_LOOP gate=none ...`；**不碰任何门**。常用参数：`-IgnoreTopRows`、`-UpdateBaseline`、`-DryRun`。历史一轮约 235 s（2026-10-07 在设备 `23049RAD8C` / 1 页 `settings` 实测，编译 + 装机 + 导航 + 截图 + 比较）；这是历史读数，不代表本机当前已验证。

- 判定走同帧三腿：红腿（对比）→ 刷基线 → 绿腿（确认稳定）。
- 阈值 `0.005`（0.5%）；噪声用 `-IgnoreTopRows` 排除，不要靠抬阈值。
- 基线更新前先备份；配置改动用字节快照还原，避免把个人配置带入。
- 守护：`utils/styleLoopBehavior.test.js`；`style:loop` 本机未验证，不作默认入口。

## 像素对照内循环（改 UI 后与原型并排，2026-11-14 立）

- 原型稿基准：`780×1688` 像素 = `390×844` pt；`1rpx = 0.52px`（按 750rpx 宽换算）。
- 生成单文件 HTML：左实现截图、右原型，标尺对齐；只对齐容器几何（内外边距、尺寸、圆角），不追字体抗锯齿。
- 对照前先确认截图是**同一帧**；跨天 / 跨设备基线不做像素判据（ADR-0043 决策 5）。
