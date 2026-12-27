const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { readFile } = require('node:fs/promises');

test('通信ログの内容と消去', async t => {
    const base = process.env.LESSON_URL || 'http://127.0.0.1:19042/';
    const browser = await chromium.launch();
    const p = await browser.newPage({viewport:{width:390,height:844}});
    const errors = [];
    p.on('pageerror',error=>errors.push(error.message));
    t.after(async()=>{ await browser.close(); assert.deepEqual(errors,[]); });
    p.setDefaultTimeout(12000);
    await p.goto(base);
    async function download(selector) {
        const [file] = await Promise.all([p.waitForEvent('download'),p.click(selector)]);
        return readFile(await file.path(),'utf8');
    }
    await p.fill('#console-input','ipconfig');
    await p.press('#console-input','Enter');
    await p.waitForSelector('#save-log:enabled');
    const log=await download('#save-log');
    assert.match(log,/ipconfig/);
    assert.match(log,/教材内/);
    await p.click('[data-cmd=clear]');
    await p.waitForSelector('#save-log:disabled');
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
});
