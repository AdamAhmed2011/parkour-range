// Runs the game's built-in self-test in a headless browser (Edge or Chrome)
// and prints the results. Needs the dev server running (npm run dev).
//
//   npm run selftest                 run all tests
//   npm run selftest -- --shot a.png also save a screenshot of normal play
//
// It talks to the browser through the "DevTools protocol" (the same thing the
// browser's F12 tools use).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_BASE = process.env.GAME_URL ?? 'http://127.0.0.1:8080/';
const PORT = 9333;
const T0 = Date.now();
const shotIdx = process.argv.indexOf('--shot');
const shotPath = shotIdx > 0 ? process.argv[shotIdx + 1] : null;

const candidates = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const browserPath = candidates.find((p) => existsSync(p));
if (!browserPath) { console.error('No Edge/Chrome found. Set BROWSER=path/to/browser'); process.exit(2); }

const profile = mkdtempSync(join(tmpdir(), 'parkour-selftest-'));
const browser = spawn(browserPath, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--disable-extensions', '--no-first-run', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// never leave the hidden browser running (a stuck one would block the next run's port)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { browser.kill(); process.exit(1); });
process.on('exit', () => { try { browser.kill(); } catch { /* already gone */ } });

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('browser did not start');
}

function client(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const logs = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + msg.params.exceptionDetails.exception?.description);
    // the test page crashed (e.g. the computer ran out of memory): say so and stop, instead of waiting forever
    if (msg.method === 'Inspector.targetCrashed') { console.error('The test page crashed (out of memory?). No results.'); browser.kill(); process.exit(1); }
    if (process.env.SELFTEST_LIVE && msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'log') console.log(`  live ${((Date.now() - T0) / 1000).toFixed(0)}s: ` + String(msg.params.args[0]?.value ?? '').split(String.fromCharCode(10))[0]);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') logs.push('console.error ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return new Promise((res) => { ws.onopen = () => res({ send, logs, close: () => ws.close() }); });
}

const evaluate = async (c, expr) => (await c.send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value;

let code = 1;
try {
  const c = await client(await connect());
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Inspector.enable');
  // never hang for ever: give up after 40 minutes
  setTimeout(() => { console.error('Self-test took more than 40 minutes: giving up.'); browser.kill(); process.exit(1); }, 40 * 60 * 1000).unref();

  await c.send('Page.navigate', { url: URL_BASE + '?selftest' + (process.env.SELFTEST_LEVELS ? '&levels=' + process.env.SELFTEST_LEVELS : '') });
  let done = null;
  for (let i = 0; i < 300 && !done; i++) { await sleep(200); done = await evaluate(c, "document.getElementById('selftest')?.dataset.done ?? null"); }
  console.log(await evaluate(c, "document.getElementById('selftest')?.textContent ?? 'no result'"));
  if (c.logs.length) console.log('\nBrowser errors:\n' + c.logs.join('\n'));
  code = done === 'pass' && c.logs.length === 0 ? 0 : 1;

  if (shotPath) {
    // screenshots in a FRESH tab (the test tab has built and thrown away dozens of levels)
    c.close();
    const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(URL_BASE)}`, { method: 'PUT' })).json();
    const c2 = await client(tab.webSocketDebuggerUrl);
    await c2.send('Runtime.enable');
    await c2.send('Page.enable');
    await sleep(3500);
    await shoot(c2);
    c2.close();
  }
} catch (e) {
  console.error(e);
  code = 1;                                  // anything that went wrong = failure
} finally {
  browser.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* browser may still hold files */ }
}
process.exit(code);

async function shoot(c) {
  {
    const menuShot = await c.send('Page.captureScreenshot', { format: 'png' });
    if (!menuShot.result) throw new Error('screenshot failed: ' + JSON.stringify(menuShot.error ?? menuShot));
    const menuPath = shotPath.replace(/[.]png$/, '') + '-menu.png';
    writeFileSync(menuPath, Buffer.from(menuShot.result.data, 'base64'));
    console.log(`screenshot saved: ${menuPath}`);
    await evaluate(c, "document.getElementById('menu').classList.remove('show')");
    await sleep(500);
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    if (!shot.result) throw new Error('screenshot failed: ' + JSON.stringify(shot.error ?? shot));
    writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));
    console.log(`\nscreenshot saved: ${shotPath}`);
    // also an overview of the whole course (orbit view)
    await evaluate(c, "dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO' }))");
    await sleep(1500);
    const orbit = await c.send('Page.captureScreenshot', { format: 'png' });
    const orbitPath = shotPath.replace(/\.png$/, '') + '-orbit.png';
    writeFileSync(orbitPath, Buffer.from(orbit.result.data, 'base64'));
    console.log(`screenshot saved: ${orbitPath}`);
    if (c.logs.length) { console.log('Browser errors:\n' + c.logs.join('\n')); code = 1; }
  }
}
