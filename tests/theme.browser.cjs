// Local static server only. Run one engine at a time, like diagram.browser.cjs.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium, webkit } = require('playwright');
const base = new URL(process.env.LESSON_URL);
assert.equal(base.hostname, '127.0.0.1');
const toggle = '[data-dit-theme-toggle]';

async function checkTheme(page, theme) {
    await page.locator('html[data-theme="' + theme + '"]').waitFor();
    assert.equal(await page.getAttribute(toggle, 'aria-pressed'), String(theme === 'dark'));
    assert.equal(await page.getAttribute(toggle, 'aria-label'), 'ダークモード');
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).colorScheme), theme);
}

async function checkLayout(page) {
    assert.equal(await page.locator('link[rel="icon"][type="image/svg+xml"]').getAttribute('href'), 'dit-favicon.svg');
    const logo = page.locator('header [data-dit-logo]');
    const credit = page.locator('[data-dit-credit]');
    assert.equal(await page.locator('[data-dit-logo]').count(), 1);
    assert.equal(await page.locator(toggle).count(), 1);
    assert.equal(await logo.getAttribute('href'), 'https://dit-lab.jp/');
    assert.ok(await logo.locator('img[alt="Dit-Lab."]').evaluate(img => img.naturalWidth > 0));
    assert.equal(await credit.count(), 2);
    for (const place of ['header', 'footer']) {
        const link = page.locator(place + ' [data-dit-credit="' + place + '"]');
        assert.equal(await link.innerText(), 'Created by Dit-Lab,(Daiki ITO)');
        assert.equal(await link.getAttribute('href'), 'https://dit-lab.jp/profile/');
        assert.ok(await link.isVisible());
    }
    const button = await page.locator(toggle).boundingBox();
    const header = await page.locator('header').boundingBox();
    const title = await page.locator('h1').boundingBox();
    const byline = await credit.first().boundingBox();
    assert.equal(button.width, 44);
    assert.equal(button.height, 44);
    assert.ok(Math.abs(button.x + button.width - header.x - header.width) < 1);
    assert.ok(button.y < byline.y && button.y + button.height >= title.y);
    assert.ok((await logo.boundingBox()).x + 44 <= title.x);
    assert.ok(title.y + title.height <= byline.y && byline.x + byline.width <= button.x);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
}

async function run(engine) {
    const browser = await engine.launch();
    const issues = [];
    try {
        const page = await browser.newPage({ colorScheme: 'light', reducedMotion: 'reduce' });
        page.context().on('page', p => p.on('pageerror', error => issues.push(error.message)));
        page.on('pageerror', error => issues.push(error.message));
        await page.context().route('**/*', route => {
            if (new URL(route.request().url()).origin === base.origin) return route.continue();
            issues.push('external request');
            return route.abort();
        });
        await page.goto(base.href);
        await checkTheme(page, 'light');
        const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        const light = await background();
        await page.emulateMedia({ colorScheme: 'dark' });
        await checkTheme(page, 'dark');
        assert.notEqual(await background(), light);
        assert.equal(await page.evaluate(() => localStorage.getItem('dit-lab-theme')), null);
        for (const width of [1280, 390, 320]) {
            await page.setViewportSize({ width, height: 844 });
            await checkLayout(page);
            assert.match(await page.innerText('.guide-link'), /コマンド解説/);
            await page.press(toggle, 'Space');
            await checkTheme(page, 'light');
            assert.equal(await background(), light);
            assert.equal(await page.evaluate(() => localStorage.getItem('dit-lab-theme')), 'light');
            await page.reload();
            await checkTheme(page, 'light');
            await page.press(toggle, 'Enter');
            await checkTheme(page, 'dark');
            await page.reload();
            await checkTheme(page, 'dark');
        }
        await page.press('[data-cmd="ping park.example"]', 'Enter');
        await page.locator('#console-input:not([readonly])').waitFor();
        await page.press('#comparison .no-time button', 'Enter');
        const detail = await page.innerText('#leg-detail');
        assert.match(detail, /応答なし/);
        const canvas = () => page.locator('canvas').evaluate(c =>
            new Promise(resolve => requestAnimationFrame(() => resolve(c.toDataURL()))));
        const dark = await canvas();
        await page.fill('#console-input', 'nslookup park.example');
        const popup = page.waitForEvent('popup');
        await page.press('.guide-link', 'Enter');
        const guide = await popup;
        await guide.waitForLoadState();
        await checkLayout(guide);
        await checkTheme(guide, 'dark');
        await guide.press(toggle, 'Space');
        await checkTheme(page, 'light');
        assert.ok((await canvas()) !== dark, 'The selected diagram must repaint on a theme change');
        await guide.press('a[href="#ping"]', 'Enter');
        await guide.locator('#ping:target').waitFor();
        await Promise.all([guide.waitForEvent('close'), guide.click('.back-link')]);
        assert.equal(await page.inputValue('#console-input'), 'nslookup park.example');
        assert.equal(await page.innerText('#leg-detail'), detail);
        assert.equal(await page.locator('#comparison [aria-pressed=true]').count(), 1);
        const download = page.waitForEvent('download');
        await page.click('#save-log');
        const text = await readFile(await (await download).path(), 'utf8');
        assert.ok(text.includes(detail));
        assert.doesNotMatch(text, /Created by|dit-lab|ダークモード/i);
        await page.reload();
        await checkTheme(page, 'light');
        assert.equal(await page.innerText('#leg-detail'), detail);
        await page.emulateMedia({ media: 'print' });
        assert.equal(await page.locator('header:visible,footer:visible').count(), 0);
        await page.emulateMedia({ media: 'screen' });
        await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
            get() { throw new DOMException('blocked', 'SecurityError'); }
        }));
        await page.goto(new URL('command-guide.html', base).href);
        await checkTheme(page, 'dark');
        await page.click(toggle);
        await checkTheme(page, 'light');
        await page.click('.back-link');
        await page.locator('#console-input').waitFor();
        await checkTheme(page, 'dark');
        await page.click(toggle);
        await checkTheme(page, 'light');
        assert.deepEqual(issues, []);
        console.log(engine.name(), 'theme, guide, selected reply and save OK');
    } finally {
        await browser.close();
    }
}

(async () => {
    await run(chromium);
    await run(webkit);
})().catch(error => { console.error(error); process.exitCode = 1; });
