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
 *   探针  module.exports = async (mp, ctx) => result
 *         mp  = automator MiniProgram 实例；ctx = { ws, screenshot }
 *         result 必须可 JSON 序列化，会原样塞进 payload.probe。
 *   出口  一行 MP_OBSERVE_PAYLOAD {"ok":..,"reason":..,"page":..,"shot":..,"probe":..}
 *         exit 0 有 payload 输出（即便 ok=false，由 ps1 判红）；其余错误也在 payload 里。
 */

const path = require('path');
const fs = require('fs');

function parseArgs(argv) {
  const out = { retries: 3, connectTimeout: 30, probe: null, screenshot: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error('缺少参数值：' + a);
      return v;
    };
    if (a === '--module') out.module = next();
    else if (a === '--ws') out.ws = next();
    else if (a === '--retries') out.retries = Math.max(1, parseInt(next(), 10) || 3);
    else if (a === '--connect-timeout') out.connectTimeout = Math.max(5, parseInt(next(), 10) || 30);
    else if (a === '--probe') out.probe = next();
    else if (a === '--screenshot') out.screenshot = next();
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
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

async function connectWithRetry(automator, ws, retries, connectTimeoutSec, log) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const t0 = Date.now();
    try {
      const mp = await automator.connect({ wsEndpoint: ws, timeout: connectTimeoutSec * 1000 });
      log('[connect] 第 ' + attempt + ' 次成功 ' + (Date.now() - t0) + 'ms');
      return mp;
    } catch (e) {
      lastErr = e;
      log('[connect] 第 ' + attempt + '/' + retries + ' 次失败 ' + (Date.now() - t0) + 'ms: ' + e.message);
      if (attempt < retries) await sleep(Math.min(2000 * attempt, 6000));
    }
  }
  const err = new Error('connect 连续 ' + retries + ' 次失败：' + (lastErr && lastErr.message));
  err.code = 'connect-failed';
  throw err;
}

// 内置探针：只回答「现在停在哪个页面」，够定位「看着的那页不是要的那页」。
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
      '用法: node mp-observe-runner.cjs --module <automator包目录> --ws ws://127.0.0.1:PORT ' +
        '[--retries 3] [--connect-timeout 30] [--probe <probe.cjs>] [--screenshot <png>]\n'
    );
    return 0;
  }
  if (!args.module || !args.ws) {
    emit({ ok: false, reason: 'bad-args', detail: '需要 --module 与 --ws' });
    return 1;
  }

  const payload = { ok: false, reason: null, page: null, shot: null, probe: null };
  let mp = null;
  try {
    const loaded = loadAutomator(args.module);
    log('automator = ' + loaded.from + ' (' + require(path.join(loaded.from, 'package.json')).version + ')');

    mp = await connectWithRetry(loaded.automator, args.ws, args.retries, args.connectTimeout, log);

    // probe 段：任何异常都记录下来，但别毁掉整个会话的结论
    try {
      if (args.probe) {
        const p = path.resolve(args.probe);
        const fn = require(p);
        if (typeof fn !== 'function') throw new Error('probe 模块必须 module.exports = async (mp, ctx) => result：' + p);
        log('probe = ' + p);
        payload.probe = await fn(mp, { ws: args.ws, screenshot: args.screenshot || null });
      } else {
        log('probe = (builtin)');
        payload.probe = await builtinProbe(mp);
      }
    } catch (e) {
      payload.reason = 'probe-failed';
      payload.probe = { error: e.message, stack: (e.stack || '').split('\n').slice(0, 6) };
    }

    try {
      const cur = await mp.currentPage();
      payload.page = cur ? cur.path : null;
    } catch (e) {
      log('[page] currentPage 失败: ' + e.message);
    }

    if (args.screenshot) {
      payload.shot = await takeScreenshot(mp, path.resolve(args.screenshot), log);
    }

    if (!payload.reason) {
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

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    emit({ ok: false, reason: 'runner-crash', detail: e.message });
    process.exit(1);
  });
