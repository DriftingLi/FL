#!/usr/bin/env node
/**
 * cdp-eval.cjs —— 对微信开发者工具主窗口做一次 CDP Runtime.evaluate。
 *
 * 为什么需要它（#3225）：模拟器宽度档与用户字号档在 CLI / automator / 公开 API 里都没有入口
 * （见 docs/design/20261207-微信开发者工具模拟用户字号能力-3157.md 与
 *  docs/design/20261210-PC模式验收取证可行性.md），唯一程序化路径是工具主窗口的 CDP +
 * React fiber 里的 redux store。本脚本只做「连上主窗口、跑一段表达式、打印结果」这一件事，
 * 具体 dispatch 什么由 --expr 传入，不在此固化（避免把非官方 reducer 名写死进仓）。
 *
 * 前置：开发者工具必须以 --remote-debugging-port=<port> 启动。
 *
 * 用法：
 *   node scripts/cdp-eval.cjs [--port 9223] [--target project|simulator] \
 *     [--expr "1+1" | --expr-file path/to/expr.js]
 *
 * 退出码：
 *   0 成功；2 参数/HTTP/WebSocket 失败；3 没有可用的 page/webview target；
 *   4 target 与 --target 不匹配（或匹配项没有 webSocketDebuggerUrl）；
 *   5 Runtime.evaluate 抛异常。
 */
'use strict';

const fs = require('node:fs');

const USAGE = [
  '用法: node scripts/cdp-eval.cjs [--port 9223] [--target project|simulator]',
  '       [--expr "1+1" | --expr-file path/to/expr.js]',
].join('\n');
const FLAGS = new Set(['--port', '--expr', '--expr-file', '--target', '--help', '-h']);

function usageFail(message) {
  console.error('CDP_USAGE ' + message);
  console.error(USAGE);
  process.exit(2);
}

function readArgValue(argv, index, name) {
  const value = argv[index + 1];
  if (value === undefined || FLAGS.has(value)) usageFail(name + ' 缺少值');
  return value;
}

function parseArgs(argv) {
  const opts = { port: 9223, expr: '1+1', exprFile: null, target: 'project' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === '--port') {
      const raw = readArgValue(argv, i, '--port');
      const port = Number(raw);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        usageFail('--port 必须是 1..65535 的整数，收到 ' + JSON.stringify(raw));
      }
      opts.port = port;
      i += 1;
    } else if (arg === '--expr') {
      opts.expr = readArgValue(argv, i, '--expr');
      i += 1;
    } else if (arg === '--expr-file') {
      opts.exprFile = readArgValue(argv, i, '--expr-file');
      i += 1;
    } else if (arg === '--target') {
      opts.target = readArgValue(argv, i, '--target');
      if (opts.target !== 'project' && opts.target !== 'simulator') {
        usageFail('--target 只支持 project 或 simulator，收到 ' + JSON.stringify(opts.target));
      }
      i += 1;
    } else {
      usageFail('未知参数 ' + JSON.stringify(arg));
    }
  }
  if (opts.exprFile && argv.includes('--expr')) {
    usageFail('--expr 与 --expr-file 只能给一个');
  }
  if (opts.exprFile) {
    opts.expr = fs.readFileSync(opts.exprFile, 'utf8');
  }
  return opts;
}

async function listTargets(port) {
  const url = 'http://127.0.0.1:' + port + '/json/list';
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(3000) });
  } catch (e) {
    throw new Error('连不上 ' + url + '（开发者工具是否以 --remote-debugging-port=' + port + ' 启动？）：' + e.message);
  }
  if (!res.ok) throw new Error(url + ' 返回 HTTP ' + res.status);
  const targets = await res.json();
  if (!Array.isArray(targets)) throw new Error(url + ' 返回的不是 target 数组');
  return targets;
}

function pickTarget(targets, kind) {
  const pages = targets.filter((t) => t.type === 'page' || t.type === 'webview');
  const match = kind === 'simulator'
    ? (t) => /__pageframe__|appservice/.test(t.url || '')
    : (t) => /electron-project\.html/.test(t.url || '');
  const found = pages.find(match);
  return found || null;
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('WebSocket 打开超时（5000ms）'));
    }, 5000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve(ws);
    }, { once: true });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('WebSocket 连接失败'));
    }, { once: true });
  });
}

function send(ws, method, params, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9);
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      ws.removeEventListener('close', onClose);
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error(method + ' 超时（' + timeoutMs + 'ms）')), timeoutMs);
    const onClose = () => finish(reject, new Error('WebSocket 在响应前关闭'));
    const onMessage = (ev) => {
      let data;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (data.id !== id) return;
      if (data.error) finish(reject, new Error(JSON.stringify(data.error)));
      else finish(resolve, data.result);
    };
    ws.addEventListener('message', onMessage);
    ws.addEventListener('close', onClose, { once: true });
    try {
      ws.send(JSON.stringify({ id, method, params }));
    } catch (e) {
      finish(reject, e);
    }
  });
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  const targets = await listTargets(opts.port);
  if (!targets.length) {
    console.error('CDP_NO_TARGETS');
    process.exit(3);
  }
  const target = pickTarget(targets, opts.target);
  const urls = targets.filter((t) => t.type === 'page' || t.type === 'webview').map((t) => t.url);
  if (!target) {
    console.error('CDP_NO_MATCH target=' + opts.target + ' urls=' + JSON.stringify(urls));
    process.exit(4);
  }
  if (!target.webSocketDebuggerUrl) {
    console.error('CDP_NO_WS ' + JSON.stringify(target.url));
    process.exit(4);
  }
  console.error('CDP_TARGET ' + target.url);
  const ws = await connect(target.webSocketDebuggerUrl);
  try {
    // 开发者工具页面可能带 CSP；不开这个开关，Runtime.evaluate 会直接报 CSP 拒绝。
    const result = await send('Runtime.evaluate', {
      expression: opts.expr,
      awaitPromise: true,
      returnByValue: true,
      allowUnsafeEvalBlockedByCSP: true,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception && result.exceptionDetails.exception.description
        || result.exceptionDetails.text;
      console.error('CDP_EXCEPTION ' + detail);
      process.exit(5);
    }
    const value = result.result && result.result.value !== undefined ? result.result.value : result.result;
    console.log('CDP_RESULT ' + JSON.stringify(value));
  } finally {
    ws.close();
  }
})().catch((e) => {
  console.error('CDP_FAIL ' + (e && e.message ? e.message : String(e)));
  process.exit(2);
});
