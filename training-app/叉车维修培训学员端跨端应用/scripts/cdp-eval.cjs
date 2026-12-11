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
 * 用法：node scripts/cdp-eval.cjs --port 9223 --expr "1+1" [--target project|simulator]
 */
const port = (() => {
  const i = process.argv.indexOf('--port');
  return i >= 0 ? Number(process.argv[i + 1]) : 9223;
})();
const exprIdx = process.argv.indexOf('--expr');
const exprFileIdx = process.argv.indexOf('--expr-file');
const expr = exprFileIdx >= 0
  ? require('node:fs').readFileSync(process.argv[exprFileIdx + 1], 'utf8')
  : (exprIdx >= 0 ? process.argv[exprIdx + 1] : '1+1');
const targetIdx = process.argv.indexOf('--target');
const targetKind = targetIdx >= 0 ? process.argv[targetIdx + 1] : 'project';

async function list() {
  const res = await fetch('http://127.0.0.1:' + port + '/json/list');
  return res.json();
}

function pick(targets) {
  const pages = targets.filter((t) => t.type === 'page' || t.type === 'webview');
  if (targetKind === 'simulator') {
    return pages.find((t) => /__pageframe__|appservice/.test(t.url)) || pages[0];
  }
  return pages.find((t) => /electron-project\.html/.test(t.url)) || pages[0];
}

(async () => {
  const targets = await list();
  if (!targets.length) { console.error('CDP_NO_TARGETS'); process.exit(3); }
  const t = pick(targets);
  if (!t || !t.webSocketDebuggerUrl) { console.error('CDP_NO_WS ' + JSON.stringify(targets.map((x) => x.url))); process.exit(4); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0;
  const send = (method, params) => new Promise((resolve, reject) => {
    const msgId = ++id;
    const onMsg = (ev) => {
      const data = JSON.parse(ev.data);
      if (data.id !== msgId) return;
      ws.removeEventListener('message', onMsg);
      data.error ? reject(new Error(JSON.stringify(data.error))) : resolve(data.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  try {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, allowUnsafeEvalBlockedByCSP: true });
    if (r.exceptionDetails) {
      console.error('CDP_EXCEPTION ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
      process.exit(5);
    }
    console.log('CDP_RESULT ' + JSON.stringify(r.result && r.result.value !== undefined ? r.result.value : r.result));
  } finally {
    ws.close();
  }
})().catch((e) => { console.error('CDP_FAIL ' + e.message); process.exit(2); });
