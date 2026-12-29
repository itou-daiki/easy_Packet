// 127.0.0.1 で静的配信し、LESSON_URL を指定して node tests/mixed.browser.cjs
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium, webkit } = require('playwright');
const base = new URL(process.env.LESSON_URL || 'http://127.0.0.1:19042/');
assert.equal(base.hostname, '127.0.0.1');

async function run(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const issues = [];
    page.on('pageerror', err => issues.push(err.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) {
        issues.push(url.origin);
        return route.abort();
      }
      // WebKit では埋め込みデータを使う。
      if (engine === webkit && url.pathname.endsWith('.json')) return route.abort();
      return route.continue();
    });
    await page.addInitScript(() => {
      let i = 0;
      const samples = [.125, .5, .875, .25, .75, .375];
      Math.random = () => samples[i++ % samples.length];
    });
    await page.goto(base.href);
    const idle = () => page.locator('#console-input:not([readonly])').waitFor();
    const preset = name => page.locator('[data-cmd="ping ' + name + '.example"]');
    const table = page.locator('#comparison');
    const latest = table.locator('tbody tr').last();
    const save = async () => {
      const dl = page.waitForEvent('download');
      await page.locator('#save-log').click();
      return readFile(await (await dl).path(), 'utf8');
    };
    const shot = async name => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      if (process.env.SCREEN_DIR) await page.locator('.observations').screenshot({
        path: process.env.SCREEN_DIR + '/' + engine.name() + '-' + name + '.png'
      });
    };
    await preset('park').press('Enter');
    await idle();
    const first = await latest.innerText();
    assert.match(await page.locator('#reading').innerText(), /4回中3回.*平均.*3回分/);
    assert.match(first, /16\.0\s+19\.0\s+応答なし\s+22\.0/);
    assert.match(first, /19\.0\s*3回分/);
    assert.match(first, /3\/4\s*75%/);
    assert.match(await save(), /応答 4回中3回（75%）.*平均（3回分）19\.0 ms/);
    await shot('partial');
    await table.locator('summary').press('Enter');
    assert.match(await table.innerText(), /1回目の 16\.0 ms が最短.*4回目の 22\.0 ms が最長/);
    assert.doesNotMatch(await table.innerText(), /null|NaN/);
    await page.setViewportSize({width:320,height:700});
    await page.locator('#same-ping').click();
    await idle();
    const previous = await table.locator('tbody tr').first().innerText();
    assert.equal(previous, first.replace('今回', '前回'));
    assert.match(await latest.innerText(), /19\.0\s*2回分.*2\/4\s*50%/s);
    assert.match(await table.innerText(), /平均は同じ.*75%から50%/);
    assert.match(await save(), /前回.*4回中3回.*3回分[\s\S]*今回.*4回中2回.*2回分/);
    await shot('two');
    await page.setViewportSize({width:1280,height:800});
    await page.locator('#same-ping').click();
    await idle();
    assert.match(await latest.innerText(), /18\.0\s*1回分.*1\/4\s*25%/s);
    await table.locator('summary').click();
    assert.doesNotMatch(await table.innerText(), /null|NaN|4回とも|差は 0\.0 ms/);
    await shot('one');
    await preset('quiet').click();
    await idle();
    assert.match(await latest.innerText(), /算出不可.*0\/4\s*0%/s);
    assert.match(await save(), /応答 4回中0回（0%）.*平均 算出不可/);
    await shot('quiet');
    await preset('school').click();
    await page.locator('#console-output').getByText(/icmp_seq=0/).nth(4).waitFor();
    await page.keyboard.press('Escape');
    await idle();
    assert.equal(await table.isVisible(), false, '別の宛先の結果を今回の欄に出さない');
    assert.match(await page.locator('#reading').innerText(), /中止.*結果.*1回.*集計しません/);
    const stopped = await save();
    assert.match(stopped, /4回中3回（75%）.*平均（3回分）19\.0 ms/);
    assert.match(stopped, /4回中0回（0%）.*平均 算出不可/);
    assert.match(stopped, /中止.*結果.*1回.*集計しません/);
    assert.doesNotMatch(stopped.split('$ ping school.example').at(-1), /今回|packet loss|0\.0 ms/);
    await shot('cancel');

    // 同じ宛先を再測定中に止めた場合は、直前に完了した2件だけを残す。
    await page.locator('#console-input').fill('ping 192.0.2.3');
    // 4回目までの短い間に確実に中止するため、3行目の追加時にボタンを押す。
    await page.locator('#console-output').evaluate(output => {
      const observer = new MutationObserver(() => {
        if (!output.lastElementChild.textContent.includes('icmp_seq=2')) return;
        observer.disconnect();
        document.getElementById('abort-btn').click();
      });
      observer.observe(output, {childList: true});
    });
    await page.locator('#console-input').press('Enter');
    await idle();
    assert.match(await page.locator('#reading').innerText(), /応答2回、時間切れ1回/);
    assert.match(await latest.innerText(), /1回分.*1\/4\s*25%/s);
    const compared = await save();
    assert.match(compared, /前回.*4回中2回[\s\S]*今回.*4回中1回/);
    const prior = await table.innerText();
    await page.locator('[data-cmd="clear"]').click();
    await idle();
    await page.locator('#restore-log').click();
    assert.equal(await table.innerText(), prior);
    assert.equal(await save(), compared);
    await page.locator('[data-cmd="clear"]').click();
    await idle();
    await preset('park').click();
    await idle();
    assert.equal(await table.locator('tbody tr').count(), 1);
    await page.locator('#restore-log').click();
    assert.equal(await table.locator('tbody tr').count(), 2);
    assert.match(await latest.innerText(), /3回分.*3\/4\s*75%/s);
    assert.deepEqual(issues, []);
    console.log(engine.name(), 'PASS');
  } finally {
    await browser.close();
  }
}

(async () => {
  await run(chromium);
  await run(webkit);
})().catch(error => { console.error(error); process.exitCode = 1; });
