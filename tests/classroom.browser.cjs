// Serve this directory locally and set LESSON_URL to the loopback server.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

async function run() {
  const base = new URL(process.env.LESSON_URL || 'http://127.0.0.1:19042/');
  assert.equal(base.hostname, '127.0.0.1');
  const browser = await chromium.launch();
  const issues = [];
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({
        viewport: { width, height: 860 }, colorScheme: width === 390 ? 'dark' : 'light'
      });
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => issues.push(error.message));
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === base.origin) return route.continue();
        issues.push(url.origin);
        return route.abort();
      });
      const shot = async name => {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        if (process.env.SCREEN_DIR) await page.screenshot({path: process.env.SCREEN_DIR + '/packet-' + name + width + '.png'});
      };
      await page.goto(base.href);
      const input = page.locator('#console-input');
      const output = page.locator('#console-output');
      const replay = page.locator('#replay-animation');
      const idle = () => page.waitForFunction(() => !document.querySelector('#console-input').readOnly);
      const enter = async text => {
        await input.fill(text);
        await input.press('Enter');
        await idle();
      };
      await shot('home');
      await enter('help');
      assert.equal(await replay.isVisible(), false, 'help has no animation');
      await enter('clear');
      assert.equal(await output.innerText(), '');
      assert.equal(await replay.isVisible(), false);
      await enter('');
      assert.match(await output.innerText(), /入力/);
      await enter('invalidcmd');
      assert.match(await output.innerText(), /認識されていません/);
      await enter('nslookup <b>ttl=15</b>');
      assert.equal(await output.locator('b').count(), 0);
      await page.getByRole('textbox', {name:'コマンド入力'}).waitFor();
      await input.fill('ping library.example');
      await page.locator('[data-cmd="nslookup school.example"]').click();
      await idle();
      assert.equal(await input.inputValue(), 'ping library.example');
      assert.match(await output.innerText(), /192\.0\.2\.1/);
      assert.deepEqual(await output.locator('.address-role').allTextContents(), ['問い合わせ先のDNS', '調べた相手']);
      await input.press('ArrowUp');
      assert.equal(await input.inputValue(), 'nslookup school.example');
      await input.press('ArrowDown');
      assert.equal(await input.inputValue(), 'ping library.example');
      const beforeClear = await output.innerText();
      await page.locator('[data-cmd="clear"]').click();
      await idle();
      assert.equal(await input.inputValue(), 'ping library.example');
      await enter('clear');
      assert.equal(await page.locator('#save-log').isDisabled(), true);
      await page.locator('#restore-log').press('Enter');
      assert.equal(await output.innerText(), beforeClear);
      assert.equal(await page.locator('#save-log').isEnabled(), true);
      await page.locator('[data-cmd="traceroute school.example"]').click();
      await page.waitForTimeout(640);
      await page.keyboard.press('Escape');
      await idle();
      assert.match(await output.innerText(), /中止/);
      assert.equal(await replay.isVisible(), false);
      await enter('clear');
      await input.fill('traceroute school.example');
      await page.locator('#run-btn').click();
      await idle();
      assert.match(await output.innerText(), /school.example \(192\.0\.2\.1\)/);
      await replay.click();
      await shot('route');
      await enter('clear');
      await page.waitForTimeout(1100);
      assert.equal(await replay.isVisible(), false);
      assert.equal(await output.innerText(), '');
      assert.equal(await page.evaluate(() => window.app.visualizer.packets.length), 0, 'no late replay packets');
      if (width === 1280) {
        await enter('ipconfig');
        assert.match(await output.innerText(), /192\.168\.1\.100/);
        await enter('route school.example');
        assert.match(await output.innerText(), /転送完了/);
        await input.fill('ping school.example');
        await input.press('Enter');
        await output.getByText(/icmp_seq=1/).first().waitFor();
        await page.locator('#abort-btn').click();
        await idle();
        assert.match(await output.innerText(), /中止/);
        await enter('ping school.example');
        assert.match(await output.innerText(), /icmp_seq=3/);
      }
      await page.goto(new URL('command-guide.html', base).href);
      await shot('guide');
      await page.locator('.back-link').click();
      await input.waitFor();
      await page.close();
      console.log('PASS ' + width);
    }
    assert.deepEqual(issues, []);
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
