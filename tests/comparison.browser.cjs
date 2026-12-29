// Playwright とローカル配信で実行。LESSON_URL は 127.0.0.1 の空きポートを指定する。
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium, webkit } = require('playwright');

const base = new URL(process.env.LESSON_URL || 'http://127.0.0.1:19042/');
assert.equal(base.hostname, '127.0.0.1');
const wide = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };

async function run(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: wide });
    page.setDefaultTimeout(18000);
    const issues = [];
    page.on('pageerror', e => issues.push(e.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === base.origin) return route.continue();
      issues.push(url.origin);
      return route.abort();
    });
    await page.addInitScript(() => {
      let i = 0;
      const series = [0, .25, .5, .75, .125, .375, .625, .875];
      Math.random = () => series[i++ % series.length];
    });
    await page.goto(base.href);
    const input = page.locator('#console-input');
    const output = page.locator('#console-output');
    const replay = page.locator('#replay-animation');
    const idle = () => page.locator('#console-input:not([readonly])').waitFor();
    const enter = async command => {
      await input.fill(command);
      await input.press('Enter');
      await idle();
    };
    const shot = async name => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      if (process.env.SCREEN_DIR) await page.screenshot({
        path: process.env.SCREEN_DIR + '/' + engine.name() + '-' + name + '.png', fullPage: true
      });
    };
    await page.locator('[data-cmd="nslookup school.example"]').press('Enter');
    await idle();
    const reading = page.locator('#reading');
    const table = page.locator('#comparison');
    const again = page.locator('#same-ping');
    assert.match(await reading.innerText(), /名前解決.*192\.0\.2\.1/);
    await shot('dns');
    await again.click();
    await idle();
    assert.match(await table.innerText(), /15\.0\s+17\.0\s+19\.0\s+21\.0\s+18\.0/);
    assert.match(await table.innerText(), /6\.0 ms/);
    const initial = await output.innerText();
    await replay.click();
    await page.setViewportSize(phone);
    await page.waitForTimeout(200);
    // 再生中の往路と復路が、回転後も図の中にあるか。
    const inBounds = () => page.evaluate(() => {
      const v = window.app.visualizer;
      return v.packets.length > 0 && v.packets.every(packet =>
        packet.route.every(n => n.x >= 0 && n.x <= v.width && n.y >= 0 && n.y <= v.height));
    });
    assert.ok(await inBounds(), '回転後のパケットが図の外にある');
    await page.getByRole('button', {name: /再生を止める.*2\/4/}).waitFor();
    assert.ok(await inBounds());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => window.app.visualizer.packets.length), 0);
    await replay.click();
    await page.getByRole('button', {name: /再生を止める.*4\/4/}).waitFor();
    await page.getByRole('button', {name: /図を再生/}).waitFor();
    assert.equal(await output.innerText(), initial);
    assert.equal(await table.locator('tbody tr').count(), 1);
    await shot('replay');
    assert.ok(await output.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop < 2),
      '末尾を読んでいたら回転後も末尾を表示する');
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await enter('ping 192.0.2.1');
    assert.match(await table.innerText(), /前回[\s\S]*今回\s+16\.0\s+18\.0\s+20\.0\s+22\.0\s+19\.0/);
    assert.match(await table.innerText(), /1\.0 ms長/);
    const both = await table.innerText();
    await table.locator('summary').press('Enter');
    assert.match(await table.innerText(), /16\.0 ms が最短.*22\.0 ms が最長.*経路/);
    await table.locator('summary').press('Enter');
    await shot('phone');
    await page.setViewportSize({width:844, height:390});
    await shot('landscape');
    await page.setViewportSize(wide);
    await page.emulateMedia({colorScheme:'light'});
    await shot('wide');
    await again.click();
    await output.getByText(/icmp_seq=0/).nth(2).waitFor();
    await page.locator('#abort-btn').click();
    await idle();
    assert.equal(await table.innerText(), both);
    assert.equal(await replay.isVisible(), false);
    await enter('clear');
    assert.equal(await table.isVisible(), false);
    await page.locator('#restore-log').press('Enter');
    assert.equal(await table.innerText(), both);
    const download = page.waitForEvent('download');
    await page.locator('#save-log').click();
    const saved = await readFile(await (await download).path(),'utf8');
    assert.match(saved, /模擬.*実測/);
    assert.match(saved, /前回.*18\.0[\s\S]*今回.*19\.0[\s\S]*1\.0 ms長/);
    await enter('ping library.example');
    assert.equal(await table.locator('tbody tr').count(), 1);
    await enter('ping school.example');
    assert.equal(await table.locator('tbody tr').count(), 2);
    assert.match(await table.innerText(), /前回\s+16\.0/);
    await page.locator('#same-trace').click();
    await idle();
    assert.match(await reading.innerText(), /3ホップ/);
    assert.equal(await table.locator('tbody tr:visible').count(), 2);
    await shot('trace');
    await page.setViewportSize(phone);
    await page.locator('[data-cmd="ping quiet.example"]').click();
    await idle();
    assert.match(await table.innerText(), /応答なし/);
    assert.doesNotMatch(await table.innerText(), /0\.0 ms|NaN/);
    await shot('quiet');
    await page.locator('[data-cmd="ping missing.example"]').click();
    await idle();
    assert.match(await reading.innerText(), /名前解決に失敗.*送信していません/);
    assert.equal(await table.isVisible(), false);
    await shot('missing');
    await page.getByRole('button', {name:'school.example で試す'}).click();
    await idle();
    assert.equal(await table.locator('tbody tr').count(), 2);
    assert.deepEqual(issues, []);
    console.log(engine.name(), 'PASS');
  } finally {
    await browser.close();
  }
}

(async () => {
  if (!process.env.WEBKIT_ONLY) await run(chromium);
  if (!process.env.CHROMIUM_ONLY) await run(webkit);
})().catch(error => { console.error(error); process.exitCode = 1; });
