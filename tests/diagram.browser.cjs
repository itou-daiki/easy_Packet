// Run with Playwright and a loopback static server. No probe leaves the fixture.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium, webkit } = require('playwright');
const base = new URL(process.env.LESSON_URL);
assert.equal(base.hostname, '127.0.0.1');

async function check(engine) {
    const browser = await engine.launch();
    try {
        const p = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
        const issues = [];
        p.on('pageerror', e => issues.push(e.message));
        await p.route('**/*', r => {
            if (new URL(r.request().url()).origin === base.origin) return r.continue();
            issues.push('external');
            return r.abort();
        });
        const idle = () => p.locator('#console-input:not([readonly])').waitFor();
        const enter = async cmd => {
            await p.fill('#console-input', cmd);
            await p.press('#console-input', 'Enter');
            await idle();
        };
        const state = () => p.innerText('#trial-state');
        const chart = () => p.getAttribute('canvas', 'aria-label');
        await p.goto(base.href);
        await enter('nslookup school.example');
        await enter('ping park.example');
        assert.ok((await p.locator('canvas').boundingBox()).y >= 0, 'typed results reveal the diagram');
        assert.match(await chart(), /PC.*ルーター.*ISP.*目的地/);
        await p.press('#same-ping', 'Enter');
        await idle();
        const cell = '#comparison tbody tr:last-child td:first-of-type button';
        await p.press(cell, 'Enter');
        assert.match(await p.innerText('#leg-detail'), /1回目.*応答なし/);
        assert.equal(await p.isVisible('#reply-key'), false);
        await p.press('#comparison tbody tr:first-child td:first-of-type button', 'Enter');
        assert.equal(await p.inputValue('#review'), '2');
        assert.match(await state(), /過去/);
        assert.match(await p.innerText('#leg-detail'), /1回目.*往復.*ms/);
        assert.equal(await p.isVisible('#reply-key'), true);
        await p.click('[data-cmd="clear"]');
        await p.click('#restore-log');
        assert.match(await p.innerText('#leg-detail'), /1回目.*往復.*ms/);
        const saved = p.waitForEvent('download');
        await p.click('#save-log');
        const log = await readFile(await (await saved).path(), 'utf8');
        assert.match(log, /表示中.*#2.*ping park.example[\s\S]*1回目.*往復.*ms/);
        await p.selectOption('#review', '3');
        assert.match(await p.innerText('#saved'), /#2/);
        await p.reload();
        assert.equal(await p.inputValue('#review'), '2');
        assert.match(await p.innerText('#leg-detail'), /1回目.*往復.*ms/);
        await p.click('#same-ping');
        await idle();
        const pair = await p.innerText('#ping-source');
        assert.match(pair, /選択 #2.*今回 #/s);
        assert.doesNotMatch(pair, /#3/);
        const compared = p.waitForEvent('download');
        await p.click('#save-log');
        const comparison = await readFile(await (await compared).path(), 'utf8');
        assert.match(comparison, /選択　#2.*3回分[\s\S]*今回　#.*1回分/);
        await p.reload();
        assert.equal(await p.innerText('#ping-source'), pair);
        await p.setViewportSize({ width: 320, height: 844 });
        await p.fill('#console-input', 'ping park.example');
        await p.press('#console-input', 'Enter');
        await p.locator('#console-output .console-line').getByText(/icmp_seq=0/).nth(3).waitFor();
        await p.keyboard.press('Escape');
        await idle();
        assert.match(await state(), /中止/);
        assert.match(await chart(), /192\.0\.2\.3/);
        assert.match(await p.innerText('#comparison-note'), /完了/);
        assert.equal(await p.isVisible('#reply-key'), false);
        await enter('ping missing.example');
        assert.match(await state(), /失敗/);
        assert.doesNotMatch(await chart(), /目的地|192\.0\.2\.3/);
        await p.press('#retry-ping','Enter');
        await idle();
        assert.match(await chart(), /192\.0\.2\.1/);
        await enter('ping quiet.example');
        assert.equal(await p.isVisible('#reply-key'), false);
        await enter('traceroute library.example');
        assert.match(await chart(), /応答なし.*192\.0\.2\.2/);
        await p.press('#path tbody tr:nth-child(2) button', 'Enter');
        assert.match(await p.innerText('#leg-detail'), /2番から応答なし/);
        assert.equal(await p.isVisible('#reply-key'), false);
        await p.press('#path tbody tr:nth-child(3) button', 'Enter');
        assert.equal(await p.isVisible('#reply-key'), true);
        await p.click('#same-route');
        await idle();
        assert.equal(await p.isVisible('#reply-key'), false);
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        assert.deepEqual(issues, []);
        console.log(engine.name(), 'diagram OK');
    } finally { await browser.close(); }
}

(async () => {
    for (const engine of [chromium, webkit]) await check(engine);
})().catch(e => { console.error(e); process.exitCode = 1; });
