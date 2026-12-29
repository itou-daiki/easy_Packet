// ブラウザは一つずつ起動する。配信先以外を遮断し、教材の例だけで操作する。
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const base = new URL(process.env.LESSON_URL || 'http://127.0.0.1:19042/');
assert.equal(base.hostname, '127.0.0.1');

async function run(engine) {
  const browser = await engine.launch();
  try {
    const p = await browser.newPage({ viewport: {width: 320, height: 720}, reducedMotion: 'reduce' });
    const issues = [];
    p.on('pageerror', e => issues.push(e.message));
    await p.route('**/*', r => {
      const url = new URL(r.request().url());
      if (url.origin !== base.origin) { issues.push(url.origin); return r.abort(); }
      return r.continue();
    });
    const at = selector => p.locator(selector);
    const idle = () => at('#console-input:not([readonly])').waitFor();
    const enter = async cmd => {
      await at('#console-input').fill(cmd);
      await at('#console-input').press('Enter');
      await idle();
    };
    const save = async () => {
      const [file] = await Promise.all([p.waitForEvent('download'), at('#save-log').click()]);
      return readFile(await file.path(), 'utf8');
    };
    const screen = () => p.evaluate(() => ({
      ip: app.visualizer.currentRoute?.map(h => h.ip),
      text: document.querySelector('.observations').innerText,
      selection: document.querySelector('#review')?.value
    }));
    const recordLegs = () => p.evaluate(() => {
      const v = app.visualizer, animate = v.animatePacketAlongRoute.bind(v);
      window.legs = [];
      v.animatePacketAlongRoute = (route, ...args) => {
        window.legs.push(route.map(n => n.hopNumber));
        return animate(route, ...args);
      };
    });
    await p.goto(base.href);
    await recordLegs();
    await enter('route park.example');
    const steps = [[0,1],[1,2],[2,3]];
    assert.deepEqual(await p.evaluate(() => window.legs), steps);
    assert.match(await at('#path').innerText(), /192\.0\.2\.0\/24.*192\.0\.2\.3/s);
    assert.equal(await at('.chosen').count(), 3);
    await enter('nslookup missing.example');
    assert.equal(await at('#retry-ping').getAttribute('data-next'), 'nslookup school.example');
    await at('#retry-ping').press('Enter');
    await idle();
    assert.match(await at('#reading').innerText(), /DNS.*回答/);
    await enter('ping library.example');
    const first = await screen();
    await enter('tracert library.example');
    const trace = await screen();
    assert.deepEqual(trace.ip, ['192.168.1.1',null,'192.0.2.2']);
    assert.match(trace.text, /2.*応答なし.*目的地.*応答/s);
    assert.doesNotMatch(await at('#path').innerText(), /10\.0\.0\.1/);
    const values = await at('#path tbody td:last-child').allTextContents();
    const log = await at('#console-output').innerText();
    const times = values.join(' ').match(/\d+\.\d{3}\b/g);
    assert.equal(times.length, 6);
    for (const ms of times) assert.ok(log.includes(ms + ' ms'), ms);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await enter('traceroute quiet.example');
    assert.match(await at('#reading').innerText(), /目的地.*応答なし/);
    await at('#review').selectOption(trace.selection);
    assert.deepEqual(await screen(), trace);
    const text = await save();
    assert.match(text, /表示中.*tracert library.example/);
    await p.reload();
    assert.deepEqual(await screen(), trace);
    assert.equal(await save(), text);
    await at('#review').selectOption(first.selection);
    assert.deepEqual(await screen(), first);
    await enter('clear');
    await at('#restore-log').press('Enter');
    assert.deepEqual(await screen(), first);
    await p.evaluate(() => { app.simulator.dnsData['library.example'] = '192.0.2.1'; });
    await enter('ping library.example');
    assert.equal(await at('#comparison tbody tr').count(), 1);
    assert.match(await at('#comparison-heading').innerText(), /192\.0\.2\.1/);
    assert.match(await at('#reading').innerText(), /192\.0\.2\.2.*比較/);
    assert.match(await save(), /192\.0\.2\.2.*比較/);
    await at('#review').selectOption(first.selection);
    assert.deepEqual(await screen(), first);
    await p.setViewportSize({width: 1180, height: 760});
    await p.emulateMedia({reducedMotion:'no-preference'});
    await recordLegs();
    await at('#review').selectOption('1');
    await at('#replay-animation').click();
    await p.getByRole('button',{name:'図を再生'}).waitFor();
    assert.deepEqual(await p.evaluate(() => window.legs), steps);
    await at('#review').selectOption(trace.selection);
    await at('#replay-animation').click();
    await at('#path .active-step').waitFor();
    await at('#review').selectOption(first.selection);
    await p.waitForTimeout(550);
    assert.equal(await p.evaluate(() => app.visualizer.packets.length), 0);
    assert.equal(await at('.active-step').count(), 0);
    assert.deepEqual(await screen(), first);
    await enter('clear');
    await p.reload();
    assert.equal(await at('#comparison').isVisible(), false);
    assert.deepEqual(issues, []);
    console.log(engine.name(), 'PASS');
  } finally { await browser.close(); }
}

(async () => { for (const engine of [chromium, webkit]) await run(engine); })()
  .catch(error => { console.error(error); process.exitCode = 1; });
