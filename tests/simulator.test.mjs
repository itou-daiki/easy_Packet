import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

// data.js と simulator.js を読み込んで評価
const dataJsCode = fs.readFileSync(path.resolve('data.js'), 'utf-8');
const simulatorCode = fs.readFileSync(path.resolve('simulator.js'), 'utf-8');

function createSimulator(customFetch = null) {
  const dummyFetch = customFetch || (async (url) => {
    // 既定ではネットワーク障害をシミュレート (fetch失敗でも埋め込みデータで動くこと)
    throw new Error('Offline mode (fetch blocked)');
  });
  const fn = new Function('fetch', `
    ${dataJsCode};
    ${simulatorCode};
    return CommandSimulator;
  `);
  const CommandSimulator = fn(dummyFetch);
  const sim = new CommandSimulator();
  // テスト高速化のため sleep を 0ms に短縮
  sim.sleep = () => Promise.resolve();
  return sim;
}

test('simulator: 未知のコマンドの挙動スナップショット', async () => {
  const simulator = createSimulator();
  const res = await simulator.execute('unknowncmd');
  assert.equal(res.length, 3);
  assert.equal(res[0].type, 'error');
  assert.match(res[0].text, /'unknowncmd' は認識されていません/);
  assert.equal(res[1].type, 'info');
});

test('simulator: help コマンドの挙動スナップショット', async () => {
  const simulator = createSimulator();
  const res = await simulator.execute('help');
  assert.ok(res.length > 5);
  assert.equal(res[0].type, 'command');
  assert.equal(res[0].text, '$ help');
  assert.equal(res[1].type, 'info');
  assert.match(res[1].text, /利用可能なコマンド/);
});

test('simulator: clear コマンドの挙動スナップショット', async () => {
  const simulator = createSimulator();
  const res = await simulator.execute('clear');
  assert.equal(res.length, 1);
  assert.equal(res[0].type, 'clear');
  assert.equal(res[0].text, '');
});

test('simulator: 引数なしコマンドのエラー出力スナップショット', async () => {
  const simulator = createSimulator();
  
  const nslookupRes = await simulator.execute('nslookup');
  assert.equal(nslookupRes[0].type, 'error');
  assert.match(nslookupRes[0].text, /ドメイン名が指定されていません/);

  const pingRes = await simulator.execute('ping');
  assert.equal(pingRes[0].type, 'error');
  assert.match(pingRes[0].text, /ドメイン名が指定されていません/);

  const tracerouteRes = await simulator.execute('traceroute');
  assert.equal(tracerouteRes[0].type, 'error');
  assert.match(tracerouteRes[0].text, /ドメイン名が指定されていません/);
});

// 【Phase 7 で反転させること】
// Phase 7-1 で www. 付きホスト名を受け入れるように修正した際、このテストは
// 「エラーにならず正常実行されること」を検証するようにアサーションを反転させる必要があります。
// 意図的なスナップショット固定のため、テスト失敗時に安易にコード側を戻さないでください。
test('【Phase 7 で反転させること】simulator: checkAndSuggestDomain (F-5) 現状挙動スナップショット', async () => {
  const simulator = createSimulator();
  
  // 現状は www. を含む入力がエラーで弾かれる挙動
  const pingWww = await simulator.execute('ping www.google.com');
  assert.equal(pingWww[0].type, 'error');
  assert.match(pingWww[0].text, /URL形式では実行できません/);

  // http:// を含む入力がエラーで弾かれる挙動
  const nslookupHttp = await simulator.execute('nslookup http://google.com');
  assert.equal(nslookupHttp[0].type, 'error');
  assert.match(nslookupHttp[0].text, /URL形式では実行できません/);
});

// ==========================================
// Phase 3: 完全オフライン・教材内容修正テスト
// ==========================================

test('Phase 3 (完全オフライン): fetch全遮断でも 4 コマンドがエラーなく完走すること', async () => {
  let fetchCalledCount = 0;
  const blockingFetch = async () => {
    fetchCalledCount++;
    throw new Error('Network disabled');
  };
  const simulator = createSimulator(blockingFetch);

  // 1. nslookup
  const nslookupRes = await simulator.execute('nslookup google.com');
  const nsErrors = nslookupRes.filter(r => r.type === 'error');
  assert.equal(nsErrors.length, 0, 'nslookup にエラー行が含まれています');

  // 2. ping
  const pingRes = await simulator.execute('ping google.com');
  const pingErrors = pingRes.filter(r => r.type === 'error');
  assert.equal(pingErrors.length, 0, 'ping にエラー行が含まれています');

  // 3. traceroute
  const traceRes = await simulator.execute('traceroute google.com');
  const traceErrors = traceRes.filter(r => r.type === 'error');
  assert.equal(traceErrors.length, 0, 'traceroute にエラー行が含まれています');

  // 4. ipconfig
  const ipconfigRes = await simulator.execute('ipconfig');
  const ipErrors = ipconfigRes.filter(r => r.type === 'error');
  assert.equal(ipErrors.length, 0, 'ipconfig にエラー行が含まれています');

  // ipconfig や traceroute の実行中に fetch が呼ばれていないこと (初期 loadData のみ例外)
  // 初期 loadData はコンストラクタで呼ばれるが、コマンド実行中には一切 fetch を呼ばない
  const countBeforeCommands = fetchCalledCount;
  await simulator.execute('ipconfig');
  await simulator.execute('ping google.com');
  assert.equal(fetchCalledCount, countBeforeCommands, 'コマンド実行中に fetch が呼び出されました');
});

test('Phase 3 (C-1): nslookup google.com の解決先が 142.251.24.139 (実在Web) であること', async () => {
  const simulator = createSimulator();
  const res = await simulator.execute('nslookup google.com');
  const addressLine = res.find(r => r.text && r.text.includes('Address: 142.251.24.139'));
  assert.ok(addressLine, 'google.com の解決先アドレスが 142.251.24.139 になっていません');

  // 8.8.8.8 は解決先 (Webサーバー) ではなく、問い合わせ先DNSサーバーとしてのみ表示されること
  const serverLine = res.find(r => r.text && r.text.includes('Address:  8.8.8.8'));
  assert.ok(serverLine, '問い合わせ先DNSサーバーとして 8.8.8.8 が表示されていません');
});

test('Phase 3 (C-1): traceroute google.com の最終目的地が 142.251.24.139 であること', async () => {
  const simulator = createSimulator();
  const res = await simulator.execute('traceroute google.com');
  const lastHop = res.filter(r => r.hopData).pop();
  assert.ok(lastHop, 'traceroute に hopData が含まれていません');
  assert.equal(lastHop.hopData.ip, '142.251.24.139');
  assert.equal(lastHop.hopData.name, 'google.com');
});

test('Phase 3 (F-2, F-9): ipconfig が安全な教育用構成を出力し、外部APIを呼ばないこと', async () => {
  const simulator = createSimulator();
  const res = await simulator.execute('ipconfig');
  const texts = res.map(r => r.text).join('\n');

  assert.match(texts, /192\.168\.1\.100/);
  assert.match(texts, /255\.255\.255\.0/);
  assert.match(texts, /192\.168\.1\.1/);
  assert.match(texts, /8\.8\.8\.8/);
  // 実IP取得失敗メッセージやプライバシー侵害情報がないこと
  assert.doesNotMatch(texts, /グローバルIPアドレスの取得に失敗しました/);
  assert.doesNotMatch(texts, /実際のIPアドレス/);
});


test('端末で不正なIPv4アドレスや余分な引数を受理しない', async () => {
  const sim = createSimulator();
  for (const input of ['ping 999.0.0.1', 'route 192.0.2.999', 'tracert 192.0.2.01', 'ipconfig x', 'clear x', 'ping constructor']) {
    const lines = await sim.execute(input);
    assert.equal(lines.ok, false, input);
    assert.equal(lines.some(line => line.hopData || line.pingStep || line.type === 'clear'), false);
  }
});

test('教材データのサイト名は大文字小文字を区別せず、名前解決と経路の宛先が一致する', async () => {
  const sim = createSimulator();
  const lookup = await sim.execute('NSLOOKUP SCHOOL.EXAMPLE');
  assert.equal(lookup.ok, true);
  assert.match(lookup.at(-1).text, /192\.0\.2\.1$/);
  const trace = await sim.execute('traceroute school.example');
  assert.equal(trace.filter(line => line.hopData).at(-1).hopData.ip, '192.0.2.1');
});

test('同じ教材の宛先をIPで指定しても経路・応答のTTLが変わらない', async () => {
  const sim = createSimulator();
  for (const target of ['school.example', '192.0.2.1']) {
    for (const cmd of ['traceroute', 'route']) {
      const lines = await sim.execute(`${cmd} ${target}`);
      assert.deepEqual(lines.filter(r => r.hopData).map(r => r.hopData.ip),
        ['192.168.1.1', '10.0.0.1', '192.0.2.1']);
    }
    const ping = await sim.execute(`ping ${target}`);
    assert.deepEqual(ping.filter(r => r.pingStep).map(r => r.pingStep.ttl), [62, 62, 62, 62]);
  }
});

test('名前解決後の応答なしは送信4回・受信0回、未登録の名前なら未送信', async () => {
  const sim = createSimulator();
  const dns = await sim.execute('nslookup quiet.example');
  assert.equal(dns.ok, true);
  assert.match(dns.at(-1).text, /192\.0\.2\.99$/);
  for (const target of ['quiet.example', '192.0.2.99']) {
    const ping = await sim.execute(`ping ${target}`);
    assert.equal(ping.ok, true, '応答がなくても教材の実行は完了');
    assert.equal(ping.filter(r => r.pingStep?.time === null).length, 4);
    assert.match(ping.at(-1).text, /4 packets transmitted, 0 packets received/);
    assert.equal(ping.some(r => r.text.includes('time=')), false);
  }
  const missing = await sim.execute('ping missing.example');
  assert.equal(missing.ok, false);
  assert.match(missing.at(-1).text, /名前解決に失敗.*送信していません/);
  assert.equal(missing.some(r => r.pingStep || r.pingHeader), false);
});

test('ping の記録は出力した4回の往復時間を使う。順番によらず平均と幅は同じ', async () => {
  const sim = createSimulator();
  // 模擬時間を決める乱数だけを固定。全て同値の場合・小数の丸めも含める。
  const random = Math.random;
  try {
    for (const [values, average, range] of [
      [[0, .25, .5, .75], '18.0', '6.0'],
      [[0, 0, 0, .125], '15.3', '1.0'],
      [[.5, .5, .5, .5], '19.0', '0.0']
    ]) {
      for (let i = 0; i < 4; i++) {
        values.push(values.shift());
        let j = 0;
        Math.random = () => values[j++];
        const lines = await sim.execute('ping school.example');
        const record = lines.at(-1).pingRecord;
        assert.equal(record.average, average);
        assert.equal(record.range, range);
        assert.deepEqual(record.times, lines.filter(r => r.pingStep).map(r => r.pingStep.time));
      }
    }
  } finally {
    Math.random = random;
  }
  const quiet = (await sim.execute('ping quiet.example')).at(-1).pingRecord;
  assert.deepEqual(quiet.times, [null, null, null, null]);
  assert.equal(quiet.average, null);
  assert.equal(quiet.range, null);
});

test('途中で中止した ping は比較用の記録を残さず、次は4回で完了する', async () => {
  const sim = createSimulator();
  for (let count = 1; count <= 4; count++) {
    let seen = 0;
    for await (const line of sim.execute('ping school.example')) {
      if (line.pingStep && ++seen === count) sim.abort();
      assert.equal(line.pingRecord, undefined);
    }
    assert.equal(seen, count);
    const next = await sim.execute('ping school.example');
    assert.equal(next.at(-1).pingRecord.times.length, 4);
  }
});

test('応答した回だけで平均と最短・最長を求め、応答率は送信した全回数で求める', () => {
  const sim = createSimulator();
  for (const times of [
    ['12.5', null, '21.5', '17.0'],
    ['0.0', '5.0', null, null],
    [null, null, '9.0', null],
    [null, null, null, null]
  ]) {
    const expected = {
      3: ['17.0', '9.0', 75, '12.5', '21.5'],
      2: ['2.5', '5.0', 50, '0.0', '5.0'],
      1: ['9.0', null, 25, '9.0', '9.0'],
      0: [null, null, 0, null, null]
    }[times.filter(t => t !== null).length];
    for (let i = 0; i < times.length; i++) {
      const r = sim.summarizePing(times);
      assert.deepEqual([r.average, r.range, r.responseRate,
        times[r.fastest] ?? null, times[r.slowest] ?? null], expected);
      assert.equal(r.received, expected[2] / 25);
      times.push(times.shift());
    }
  }
});

test('公園は名前でもIPでも同じ例を順に試せる。中止しても次の例に進まない', async () => {
  const sim = createSimulator();
  const first = (await sim.execute('ping park.example')).at(-1).pingRecord;
  assert.equal(first.ip, '192.0.2.3');
  assert.equal(first.responseRate, 75);
  assert.equal(first.times[2], null);
  for await (const result of sim.execute('ping 192.0.2.3')) {
    if (result.pingStep?.seq === 1) sim.abort();
    assert.equal(result.pingRecord, undefined);
  }
  for (const [target, count] of [['192.0.2.3', 2], ['park.example', 1], ['park.example', 3]]) {
    const lines = await sim.execute('ping ' + target);
    const record = lines.at(-1).pingRecord;
    assert.equal(record.received, count);
    assert.equal(lines.filter(r => r.pingStep?.time === null).length, 4 - count);
    assert.equal(lines.filter(r => r.text.includes('time=')).length, count);
    assert.equal(lines.ok, true);
  }
});

test('PC設定にあるゲートウェイと中継機器で経路を打ち切り、転送先を重複させない', async () => {
  const sim = createSimulator();
  for (const [target, expected] of [['192.168.1.1', ['192.168.1.1']], ['10.0.0.1', ['192.168.1.1', '10.0.0.1']]]) {
    for (const cmd of ['route', 'tracert', 'ping']) {
      const lines = await sim.execute(cmd + ' ' + target);
      const head = lines.find(r => r.tracerouteHeader || r.pingHeader);
      assert.deepEqual((head.tracerouteHeader || head.pingHeader).routes.map(h => h.ip), expected);
      if (cmd === 'route') {
        const decisions = lines.filter(r => r.hopData);
        assert.equal(decisions[0].hopData.dest, target === '10.0.0.1' ? '10.0.0.0/8' : target);
        assert.doesNotMatch(decisions[0].text, /外部網|デフォルト/);
      }
      if (cmd === 'ping') assert.equal(lines.find(r => r.pingStep).pingStep.ttl, 65 - expected.length);
    }
  }
});

test('経路表の選択と転送する区間が一致する。未登録の直接指定に架空の成功を付けない', async () => {
  const sim = createSimulator();
  const lines = await sim.execute('route library.example');
  assert.deepEqual(lines.filter(l => l.hopData).map(l => [l.hopData.dest, l.hopData.ip]), [
    ['0.0.0.0/0', '192.168.1.1'], ['0.0.0.0/0', '10.0.0.1'], ['192.0.2.0/24', '192.0.2.2']
  ]);
  for (const ip of ['192.168.1.100', '203.0.113.199']) {
    for (const cmd of ['route', 'ping', 'traceroute']) {
      const result = await sim.execute(cmd+' '+ip);
      assert.equal(result.some(r => r.pingStep || r.hopData), false);
      assert.match(result.at(-1).text, /自分のPC|教材に.*登録/);
    }
  }
});

test('経路の途中の応答なしと、最後の応答なしを区別し、表の数値は記録どおりにする', async () => {
  const sim = createSimulator();
  for (const [target,index] of [['library.example',1], ['192.0.2.2',1], ['quiet.example',2]]) {
    const result = await sim.execute('traceroute ' + target);
    const hops = result.filter(r => r.hopData);
    assert.equal(hops.length, 3);
    assert.deepEqual(hops[index].hopData.times, [null, null, null]);
    assert.equal(hops[index].hopData.ip, null);
    for (const [i,r] of hops.entries()) {
      if (i !== index) assert.deepEqual(r.hopData.times, [...r.text.matchAll(/([0-9.]+) ms/g)].map(m => m[1]));
    }
    assert.equal(hops.at(-1).hopData.ip, index === 1 ? '192.0.2.2' : null);
  }
});

test('同じIPなら名前の別表記だけでpingの往復時間は変わらない', async () => {
  const sim = createSimulator();
  const rand = Math.random;
  try {
    Math.random = () => 0.5;
    const results = [];
    for (const name of ['school.example', 'example-school.ac.jp', '192.0.2.1']) {
      results.push((await sim.execute('ping '+name)).at(-1).pingRecord.average);
    }
    assert.deepEqual(results, ['19.0', '19.0', '19.0']);
  } finally { Math.random = rand; }
});

test('URL誤入力の訂正は登録済みの同じ宛先だけを使い、再実行までは送信しない', async () => {
  const sim = createSimulator();
  for (const [command, input, target] of [
    ['nslookup', 'https://library.example/books', 'library.example'],
    ['ping', 'https://park.example?class=2', 'park.example'],
    ['route', 'library.example:443/books', 'library.example'],
    ['traceroute', 'http://192.0.2.2/lesson', '192.0.2.2']
  ]) {
    const result = await sim.execute(command + ' ' + input);
    assert.equal(result.ok, false);
    assert.equal(result[0].correction, command + ' ' + target);
    assert.equal(result[1].text, '入力例　' + result[0].correction);
    assert.ok(!result.some(line => line.pingHeader || line.tracerouteHeader || line.dns));
  }
  assert.equal(sim.parkRun, 0);
  for (const input of ['https://www.library.example/books', 'https://missing.example/',
    'https://library.example@park.example/', 'https://192.0.2.300/', 'https:///books', 'https://library.example/ extra']) {
    const result = await sim.execute('ping ' + input);
    assert.equal(result.ok, false);
    assert.equal(result[0].correction, undefined);
    assert.ok(!result.some(line => line.text.startsWith('入力例　')));
  }
});
