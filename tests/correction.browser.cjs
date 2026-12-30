// 教材を配信するループバックだけを許可。1ブラウザずつ実行する。
const { chromium, webkit } = require('playwright');
const { readFile } = require('node:fs/promises');
const assert = require('node:assert/strict');
const base = new URL(process.env.LESSON_URL);
assert.equal(base.hostname, '127.0.0.1');

async function check(engine) {
    const browser = await engine.launch();
    try {
        const p = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
        const errors = [];
        p.on('pageerror', e => errors.push(e.message));
        await p.route('**/*', route => {
            if (new URL(route.request().url()).origin === base.origin) return route.continue();
            errors.push('external');
            return route.abort();
        });
        const input = p.locator('#console-input');
        const run = async selector => {
            await p.press(selector, 'Enter');
            await p.locator('#console-input:not([readonly])').waitFor();
        };
        const enter = async command => {
            await input.fill(command);
            await run('#console-input');
        };
        const save = async () => {
            const [file] = await Promise.all([p.waitForEvent('download'), p.click('#save-log')]);
            return readFile(await file.path(), 'utf8');
        };

        await p.goto(base.href);
        await enter('nslookup https://park.example/map');
        assert.equal(await p.getAttribute('#retry-ping', 'data-next'), 'nslookup park.example');
        assert.match(await p.innerText('#leg-detail'), /未送信/);
        await run('#retry-ping');
        assert.match(await p.innerText('#reading'), /park.example.*192\.0\.2\.3/);
        await run('#same-ping');
        await enter('ping https://park.example/map');
        await run('#retry-ping');
        assert.match(await p.innerText('#ping-source'), /前回 #3.*今回 #5/s);
        assert.match(await p.getAttribute('canvas', 'aria-label'), /目的地 192\.0\.2\.3/);
        await enter('ping 192.0.2.345');
        assert.equal(await p.isVisible('#retry-ping'), false);
        await p.setViewportSize({ width: 320, height: 740 });
        await input.fill('route library.example');
        await p.press('#edit-command', 'Enter');
        assert.equal(await input.inputValue(), 'ping 192.0.2.345');
        assert.ok(await input.evaluate(el => document.activeElement === el));
        await p.click('#restore-draft');
        assert.equal(await input.inputValue(), 'route library.example');
        await p.press('#edit-command', 'Enter');
        await enter('ping 192.0.2.3');
        assert.equal(await input.inputValue(), 'route library.example');
        assert.equal(await p.isVisible('#restore-draft'), false);
        const history = await save();
        const starts = history.split('\n').filter(line => line.startsWith('$ '));
        assert.equal(starts.length, 7);
        starts.forEach((line, i) => assert.equal(line.match(/#(\d+) \d\d:\d\d:\d\d$/)?.[1], String(i + 1)));
        assert.equal(history.split('\n').filter(line => line.startsWith('未送信　')).length, 3);
        assert.match(starts[5], /ping 192\.0\.2\.345　#6 \d\d:\d\d:\d\d$/);
        assert.doesNotMatch(history, /route library.example/);
        await p.selectOption('#review', '4');
        await save();
        await p.reload();
        assert.equal(await p.inputValue('#review'), '4');
        await run('#retry-ping');
        assert.match(await p.innerText('#comparison-heading'), /192\.0\.2\.3/);
        await p.selectOption('#review', '6');
        await p.press('#edit-command', 'Enter');
        assert.equal(await input.inputValue(), 'ping 192.0.2.345');
        await enter('ping missing.example');
        assert.equal(await p.getAttribute('#retry-ping', 'data-next'), 'ping school.example');
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        assert.deepEqual(errors, []);
        console.log(engine.name(), 'correction PASS');
    } finally {
        await browser.close();
    }
}

(async () => {
    for (const engine of [chromium, webkit]) await check(engine);
})().catch(error => { console.error(error); process.exitCode = 1; });
