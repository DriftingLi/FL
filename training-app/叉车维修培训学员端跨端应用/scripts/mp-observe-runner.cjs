#!/usr/bin/env node
'use strict';

/**
 * mp-observe-runner.cjs —— 小程序 B 档取证的单进程执行体（被 scripts/mp-observe.ps1 调用）。
 *
 * 为什么单独一个进程、且只连一次（#3043 收尾 retro / 陷阱 7，见
 * docs/design/20261120-小程序端自动化取证方法（miniprogram-automator）.md:227-239）：
 *   disconnect 之后该自动化端口即失效，二次 connect 会报
 *   "check if target project window is opened with automation enabled"。
 *   ⇒ 探活、探针、截图必须挤在同一个 connect 生命周期里。本文件就是那个生命周期。
 *
 * 契约：
 *   入参  --module <miniprogram-automator 包目录>  --ws <ws://127.0.0.1:PORT>
 *         [--retries N] [--connect-timeout S] [--probe <probe.cjs>] [--screenshot <path>]
 *         [--expect-page <page.path>]
 *   探针  module.exports = async (mp, ctx) => result
 *         mp  = automator MiniProgram 实例；ctx = { ws, screenshot }
 *         result 必须可 JSON 序列化，会原样塞进 payload.probe。
 *   出口  一行 MP_OBSERVE_PAYLOAD {"ok":..,"reason":..,"page":..,"shot":..,"probe":..,"gate":..}
 *
 *   登录态 / 目标页闸：以探针结束后的 currentPage().path 为准。落到 pages/login/login
 *   或给了 --expect-page 却落在别的页 ⇒ ok=false、reason=AUTH_REQUIRED（不再 ok=true）。
 *   不给 --expect-page 时不比对目标页，但登录页仍照样判 AUTH_REQUIRED。
 *
 *   内置探针（不给 --probe 时）除「现在停在哪个页面」外，还带两段公共读数：
 *     device = 会话当前设备档（windowWidth / pixelRatio / model）
 *     fonts  = 当前页 text 节点字号直方图（automator 只认 tag 选择器，详见 mp-observe-readers.cjs）
 *   探针里要复用这两段，`require('./mp-observe-readers.cjs')` 即可，别重写。
 *         exit 0 有 payload 输出（即便 ok=false，由 ps1 判红）；其余错误也在 payload 里。
 */

const path = require('path');
const fs = require('fs');
const readers = require('./mp-observe-readers.cjs');

function parseArgs(argv) {
  const out = { retries: 3, connectTimeout: 30, readyTimeout: 90, probe: null, screenshot: null, expectPage: null, wsCandidates: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error('缺少参数值：' + a);
      return v;
    };
    if (a === '--module') out.module = next();
    else if (a === '--ws') out.wsCandidates.push(next());
    else if (a === '--retries') out.retries = Math.max(1, parseInt(next(), 10) || 3);
    else if (a === '--connect-timeout') out.connectTimeout = Math.max(5, parseInt(next(), 10) || 30);
    else if (a === '--ready-timeout') out.readyTimeout = Math.max(0, parseInt(next(), 10) || 0);
    else if (a === '--probe') out.probe = next();
    else if (a === '--screenshot') out.screenshot = next();
    else if (a === '--expect-page') out.expectPage = next();
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

// 观测判据只认真的看着的那一页：登录页是准入页，不是任何票的观测目标。
const LOGIN_PAGE = 'pages/login/login';
const AUTH_REQUIRED_REASON = 'AUTH_REQUIRED';

function normalizePagePath(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim().replace(/[?#].*$/, '').replace(/^\/+/, '').replace(/\/+$/, '');
  return s || null;
}

function evaluatePageGate(actualPage, expectedPage) {
  const actual = normalizePagePath(actualPage);
  const expected = normalizePagePath(expectedPage);
  if (!actual) {
    return { ok: false, reason: AUTH_REQUIRED_REASON, kind: 'page-missing', actual: null, expected };
  }
  if (actual === LOGIN_PAGE) {
    return { ok: false, reason: AUTH_REQUIRED_REASON, kind: 'login-required', actual, expected };
  }
  if (expected && actual !== expected) {
    return { ok: false, reason: AUTH_REQUIRED_REASON, kind: 'page-mismatch', actual, expected };
  }
  return { ok: true, reason: null, kind: expected ? 'matched' : 'not-restricted', actual, expected };
}

// 只读登录态存在性（只回布尔，绝不把 token / user 内容带进日志或 payload）。
// 仅在页面闸拒绝时作为归因旁证；读不到不影响闸的结论。
async function readAuthPresence(mp) {
  try {
    const raw = await mp.evaluate(function () {
      var token = wx.getStorageSync('auth_token');
      var user = wx.getStorageSync('auth_user');
      return JSON.stringify({
        tokenPresent: typeof token === 'string' && token.length > 0,
        userPresent: user !== null && user !== undefined && user !== '' && (typeof user !== 'object' || Object.keys(user).length > 0)
      });
    });
    if (typeof raw !== 'string') return { error: '返回不是字符串' };
    return JSON.parse(raw);
  } catch (e) {
    return { error: e && e.message ? e.message : String(e) };
  }
}

function loadAutomator(moduleDir) {
  const candidates = [moduleDir, path.join(moduleDir, 'node_modules', 'miniprogram-automator')];
  const errors = [];
  for (const c of candidates) {
    try {
      return { automator: require(c), from: c };
    } catch (e) {
      errors.push(c + ': ' + e.message);
    }
  }
  const err = new Error('加载 miniprogram-automator 失败（试过 ' + candidates.join(' | ') + '）\n' + errors.join('\n'));
  err.code = 'module-not-found';
  throw err;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 开发者工具进程同时监听很多端口（IDE server / 编译服务 / 推送 / 自动化 …），
// 只有其中一个真的说 automator 的 WS 协议。所以别猜「哪个是新出现的」，直接拿候选表逐个握手：
//   实测一次 cli auto 之后进程上有 7 个 LISTENING（9445,15087,25085,32123,48897,49401,60419），
//   只有自动化端口能 connect（44ms 成功），其余全部
//   "check if target project window is opened with automation enabled" 或 "Connection closed"。
// 以前按「新出现的最小端口」挑，挑中非自动化端口就报 connect-failed / no-automation-port
// —— 这才是「微信开发者工具经常失败」的主因，不是环境坏了。
async function connectToAnyCandidate(automator, candidates, retries, connectTimeoutSec, log) {
  let lastErr = null;
  // 第一轮：每个候选给一个短握手超时（4 s 足够分辨「说不说协议」）
  for (const ws of candidates) {
    const t0 = Date.now();
    try {
      const mp = await automator.connect({ wsEndpoint: ws, timeout: Math.min(connectTimeoutSec, 4) * 1000 });
      log('[connect] 命中 ' + ws + '（' + (Date.now() - t0) + 'ms）');
      return { mp, ws };
    } catch (e) {
      lastErr = e;
      log('[connect] ' + ws + ' 不是自动化端口（' + (Date.now() - t0) + 'ms）: ' + String(e.message).slice(0, 80));
    }
  }
  // 第二轮：可能小程序还没起来，对每个候选按 retries 再等一轮
  for (let attempt = 1; attempt <= retries; attempt++) {
    await sleep(Math.min(3000 * attempt, 8000));
    for (const ws of candidates) {
      try {
        const mp = await automator.connect({ wsEndpoint: ws, timeout: connectTimeoutSec * 1000 });
        log('[connect] 第 ' + attempt + ' 轮重试命中 ' + ws);
        return { mp, ws };
      } catch (e) {
        lastErr = e;
      }
    }
    log('[connect] 第 ' + attempt + '/' + retries + ' 轮重试：候选 ' + candidates.length + ' 个都不应答');
  }
  const err = new Error('候选端口全部连不上（' + candidates.join(',') + '）：' + (lastErr && lastErr.message));
  err.code = 'connect-failed';
  throw err;
}

// 等页面就绪：连上了不等于小程序起来了。暖启时 35 s 足够，冷启（尤其上一次 cli close 关过项目、
// 这次 auto 重新打开要重新编译）实测到 100 s 都还在白屏——此时 currentPage() 直接抛
// "Cannot destructure property 'rawPath' of 't.getPageMetaByWebviewId(...)' as it is null"。
// 固定 sleep 猜不准，所以改成轮询：拿得到 currentPage().path 才算就绪。
async function waitForReady(mp, timeoutSec, log) {
  const deadline = Date.now() + timeoutSec * 1000;
  let lastErr = null;
  let attempt = 0;
  let prevPath = null;
  for (;;) {
    attempt++;
    try {
      const page = await mp.currentPage();
      const p = page && page.path;
      if (p) {
        let stack = null;
        try {
          stack = await mp.pageStack();
        } catch (e) {
          lastErr = e;
          prevPath = null;
          stack = null;
        }
        const stackPaths = (stack || []).map((item) => item && item.path).filter(Boolean);
        if (!stackPaths.includes(p)) {
          lastErr = new Error('currentPage=' + p + ' 不在 pageStack 中');
          prevPath = null;
        } else {
        // 就绪 = 同一个页面连读两次都还是它。启动页（pages/index/index）会自己 redirect 走，
        // 只认「有页面」会取证到启动页，读数就和截图对不上了。
          if (prevPath === p) {
            log('[ready] 就绪 ' + p + '（第 ' + attempt + ' 次探测，等 ' + Math.round((timeoutSec * 1000 - (deadline - Date.now())) / 1000) + 's）');
            return page;
          }
          prevPath = p;
          log('[ready] 第 ' + attempt + ' 次见到 ' + p + '，等它稳定');
        }
      } else {
        lastErr = new Error('currentPage 返回空');
        prevPath = null;
      }
    } catch (e) {
      lastErr = e;
      prevPath = null;
    }
    if (Date.now() >= deadline) break;
    if (!prevPath && lastErr) log('[ready] 第 ' + attempt + ' 次未就绪: ' + lastErr.message);
    await sleep(1000);
  }
  const err = new Error('页面在 ' + timeoutSec + ' s 内未就绪（最后一次：' + (lastErr && lastErr.message) + '）');
  err.code = 'page-not-ready';
  throw err;
}

// 内置探针：回答「现在停在哪个页面 + 这一档的字号长什么样」。
// 字号口径与坑位在 mp-observe-readers.cjs 文件头（automator 只认 tag 选择器；
// fields({computedStyle}) 跨作用域必报 could not be cloned）。
async function builtinProbe(mp) {
  const page = await mp.currentPage();
  const result = { page: page ? page.path : null };
  try {
    const stack = await mp.pageStack();
    result.stack = (stack || []).map((p) => (p && p.path) || null);
  } catch (e) {
    result.stackError = e.message;
  }
  try {
    const data = await page.data();
    result.dataKeys = Object.keys(data || {});
  } catch (e) {
    result.dataError = e.message;
  }
  // 公共读数两段，各自容错：读数缺一段不该毁掉「停在哪一页」这个结论
  try {
    result.device = await readers.readDeviceInfo(mp);
  } catch (e) {
    result.deviceError = e.message;
  }
  // 内置探针只作诊断，限 80 个节点，别让冷页把 -WatchdogSeconds 吃掉。
  // 传 mp 而不是 page：readTextFonts 会自己重取 currentPage（页面栈一动 page 句柄就失效，
  // 曾报 "page is not on top of page stack"，见 mp-observe-readers.cjs 文件头）。
  try {
    result.fonts = await readers.readTextFonts(mp, { max: 80 });
  } catch (e) {
    result.fontsError = e.message;
  }
  return result;
}

async function takeScreenshot(mp, file, log) {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await mp.screenshot({ path: file });
      if (!fs.existsSync(file)) throw new Error('截图文件没落地：' + file);
      const bytes = fs.statSync(file).size;
      log('[screenshot] ok ' + bytes + ' B -> ' + file);
      return { ok: true, bytes, file, attempts: attempt };
    } catch (e) {
      log('[screenshot] 第 ' + attempt + ' 次失败: ' + e.message);
      if (attempt < 2) await sleep(1500);
      else return { ok: false, error: e.message, file };
    }
  }
}

function emit(payload) {
  process.stdout.write('\nMP_OBSERVE_PAYLOAD ' + JSON.stringify(payload) + '\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = (m) => process.stdout.write('[runner] ' + m + '\n');

  if (args.help) {
    process.stdout.write(
      '用法: node mp-observe-runner.cjs --module <automator包目录> --ws ws://127.0.0.1:PORT [--ws ...更多候选] ' +
      '[--retries 3] [--connect-timeout 30] [--ready-timeout 90] [--expect-page <page.path>] [--probe <probe.cjs>] [--screenshot <png>]\n'
    );
    return 0;
  }
  if (!args.module || args.wsCandidates.length === 0) {
    emit({ ok: false, reason: 'bad-args', detail: '需要 --module 与至少一个 --ws' });
    return 1;
  }

  const payload = { ok: false, reason: null, page: null, ws: null, shot: null, probe: null, gate: null };
  let mp = null;
  try {
    const loaded = loadAutomator(args.module);
    log('automator = ' + loaded.from + ' (' + require(path.join(loaded.from, 'package.json')).version + ')');

    const hit = await connectToAnyCandidate(loaded.automator, args.wsCandidates, args.retries, args.connectTimeout, log);
    mp = hit.mp;
    payload.ws = hit.ws;

    const readyPage = await waitForReady(mp, args.readyTimeout, log);
    payload.page = readyPage.path;
    // 准入页一进来就能判：落到登录页说明 build 产物没有有效登录态，别再把探针跑在错页上。
    const entryGate = evaluatePageGate(readyPage.path, null);

    // probe 段：任何异常都记录下来，但别毁掉整个会话的结论
    if (!entryGate.ok) {
      log('[gate] AUTH_REQUIRED（' + entryGate.kind + '）：初始落点是 ' + entryGate.actual + '，跳过探针');
    } else {
      try {
        if (args.probe) {
          const p = path.resolve(args.probe);
          const fn = require(p);
          if (typeof fn !== 'function') throw new Error('probe 模块必须 module.exports = async (mp, ctx) => result：' + p);
          log('probe = ' + p);
          payload.probe = await fn(mp, { ws: payload.ws, screenshot: args.screenshot || null });
        } else {
          log('probe = (builtin)');
          payload.probe = await builtinProbe(mp);
        }
      } catch (e) {
        payload.reason = 'probe-failed';
        payload.probe = { error: e.message, stack: (e.stack || '').split('\n').slice(0, 6) };
      }
    }

    // 探针结束后必须重新读当前页。读不到就保持 page=null，绝不能沿用探针前的页去判闸：
    // 探针可能刚刚导航到登录页/别页，旧页满足期望不等于最终页满足。
    payload.page = null;
    try {
      const cur = await mp.currentPage();
      if (cur && typeof cur.path === 'string' && cur.path.trim()) payload.page = cur.path;
      else log('[page] currentPage 没有可用 path');
    } catch (e) {
      log('[page] currentPage 失败: ' + e.message);
    }

    if (args.screenshot) {
      payload.shot = await takeScreenshot(mp, path.resolve(args.screenshot), log);
    }

    // 闸在截图之后、判 ok 之前：探针可以自己导航，但最终停的那一页必须是期望页。
    const finalGate = evaluatePageGate(payload.page, args.expectPage);
    const gate = entryGate.ok
      ? Object.assign({}, finalGate, { stage: 'final', entryPage: readyPage.path })
      : Object.assign({}, entryGate, { stage: 'entry', entryPage: readyPage.path });
    payload.gate = gate;
    if (!gate.ok) {
      payload.ok = false;
      payload.reason = gate.reason;
      payload.detail = gate.kind === 'login-required'
        ? '落地页是登录页 ' + LOGIN_PAGE + '：build 产物 storage 为空或登录态已失效（先按方法文档「登录态」段注入）'
        : gate.kind === 'page-mismatch'
          ? '落地页 ' + gate.actual + ' 不是期望页 ' + gate.expected
          : '读不到最终 currentPage().path，无法确认登录态/目标页';
      log('[gate] ' + payload.reason + '（' + gate.kind + (gate.expected ? '，期望 ' + gate.expected : '') + '）：' + payload.detail);
      payload.gate.authPresence = await readAuthPresence(mp);
    } else if (!payload.reason) {
      payload.ok = true;
      if (payload.shot && !payload.shot.ok) {
        payload.ok = false;
        payload.reason = 'screenshot-failed';
      }
    }
  } catch (e) {
    payload.ok = false;
    payload.reason = payload.reason || e.code || 'runner-error';
    payload.detail = e.message;
    log('[error] ' + e.message);
    // 失败也要留一张图：页面没就绪时它就是白屏，是判「预热不足 / 真故障」的直接证据
    if (mp && args.screenshot && !payload.shot) {
      try {
        payload.shot = await takeScreenshot(mp, path.resolve(args.screenshot), log);
      } catch (e2) {
        log('[warn] 失败态截图也失败: ' + e2.message);
      }
    }
  } finally {
    if (mp) {
      try {
        await mp.disconnect();
        log('disconnect ok');
      } catch (e) {
        log('[warn] disconnect 失败（端口已废，不影响结论）: ' + e.message);
      }
    }
  }

  emit(payload);
  return 0;
}

module.exports = { normalizePagePath, evaluatePageGate, parseArgs, LOGIN_PAGE, AUTH_REQUIRED_REASON };

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((e) => {
      emit({ ok: false, reason: 'runner-crash', detail: e.message });
      process.exit(1);
    });
}
