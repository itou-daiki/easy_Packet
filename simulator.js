// コマンドシミュレーター (Phase 4: ストリーミング化対応)
class CommandSimulator {
    constructor() {
        // オフライン用埋め込みデータで初期化 (data.js から同期的に取得)
        this.dnsData = typeof DEFAULT_DNS_DATA !== 'undefined' ? Object.assign({}, DEFAULT_DNS_DATA) : {};
        this.routesData = typeof DEFAULT_ROUTES_DATA !== 'undefined' ? Object.assign({}, DEFAULT_ROUTES_DATA) : {};
        this.routingTables = typeof DEFAULT_ROUTING_TABLES !== 'undefined' ? Object.assign({}, DEFAULT_ROUTING_TABLES) : {};
        this.parkRun = 0;
        this.isAborted = false;
        this.currentSleepResolve = null;
        this.loadData();
    }

    async loadData() {
        try {
            const [dnsResponse, routesResponse] = await Promise.all([
                fetch('dns.json'),
                fetch('routes.json?v=20261230c')
            ]);
            if (dnsResponse.ok) this.dnsData = await dnsResponse.json();
            if (routesResponse.ok) this.routesData = await routesResponse.json();
        } catch (error) {
            // オフライン時・file:// 環境は埋め込みデータをそのまま使用
        }
    }

    abort() {
        this.isAborted = true;
        if (typeof this.currentSleepResolve === 'function') {
            this.currentSleepResolve();
            this.currentSleepResolve = null;
        }
    }

    resetAbort() {
        this.isAborted = false;
        this.currentSleepResolve = null;
    }

    // 全角文字は表示幅2セルとして数え、表の列を揃える
    padDisplay(str, width) {
        const t = String(str);
        let w = 0;
        for (const ch of t) {
            w += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1;
        }
        return t + ' '.repeat(Math.max(0, width - w));
    }

    sleep(ms) {
        if (this.isAborted) return Promise.resolve();
        return new Promise(resolve => {
            const timer = setTimeout(() => {
                this.currentSleepResolve = null;
                resolve();
            }, ms);
            this.currentSleepResolve = () => {
                clearTimeout(timer);
                resolve();
            };
        });
    }

    lookup(domain) {
        if (!Object.hasOwn(this.dnsData, domain)) return undefined;
        const ip = this.dnsData[domain];
        // 旧教材で TIMEOUT と記録していた相手にも問い合わせ先のIPがある。
        return ip === 'TIMEOUT' ? '192.0.2.99' : ip;
    }

    // nslookup コマンド (AsyncGenerator)
    async *nslookup(domain) {
        if (!domain) {
            yield { type: 'error', text: 'ドメイン名が指定されていません', failed: true };
            yield { type: 'info', text: '使い方: nslookup <ドメイン名>' };
            yield { type: 'info', text: '例: nslookup school.example' };
            return;
        }

        // URL形式チェック
        const check = this.checkAndSuggestDomain(domain, 'nslookup');
        if (check.hasError) {
            for (const item of check.results) {
                yield Object.assign({}, item, { failed: true });
            }
            return;
        }

        yield { type: 'command', text: `$ nslookup ${domain}` };
        const lesson = domain.endsWith('.example');
        yield { type: 'info', text: lesson ? 'サーバー:  dns.example' : 'サーバー:  dns.google' };
        const dns = lesson ? '192.0.2.53' : '8.8.8.8';
        yield { type: 'info', text: 'Address:  ' + dns, dns, addressRole: '問い合わせ先のDNS' };
        yield { type: 'success', text: '' };

        await this.sleep(200);
        if (this.isAborted) return;

        // オフラインDNSデータから検索
        const ip = this.lookup(domain);

        if (!ip) {
            yield { type: 'error', text: `名前解決に失敗しました。教材に ${domain} は登録されていません。`, failed: true };
            return;
        }

        yield { type: 'success', text: `名前:    ${domain}` };
        yield { type: 'success', text: `Address: ${ip}`, addressRole: '調べた相手', resolvedIp: ip };
    }

    routeFor(domain, ip) {
        // 同じIPは同じ教材内の経路をたどる。中継機器を指定したときはそこで止める。
        const paths = Object.values(this.routesData);
        const known = paths.find(hops => hops.at(-1)?.ip === ip);
        if (known) {
            if (domain === ip || known.at(-1).name === domain) return known;
            return [...known.slice(0, -1), { ...known.at(-1), name: domain }];
        }
        const through = paths.find(hops => hops.some(hop => hop.ip === ip));
        if (through) return through.slice(0, through.findIndex(hop => hop.ip === ip) + 1);
        const access = (this.routesData['school.example'] || DEFAULT_ROUTES_DATA['school.example']).slice(0, 2);
        if (ip === '192.0.2.53') return [...access, { ip, name: 'dns.example', time: 12 }];
        // 名前だけを収録した既存教材には共通のモデル経路を使う。
        const name = Object.keys(this.dnsData).find(key => this.lookup(key) === ip);
        if (!name && ip !== '8.8.8.8') return null;
        return [...access,
            { ip: '198.51.100.1', name: 'backbone-router.net', time: 18 },
            { ip: '203.0.113.1', name: 'ix-router.net', time: 24 },
            { ip, name: name || 'dns.google', time: 28 }
        ];
    }

    // ログの値を 0.1 ms 単位で集計。応答なしと 0 ms を区別し、元の送信順を保つ。
    summarizePing(times) {
        const ticks = times.map(t => t === null ? null : Math.round(Number(t) * 10));
        const replies = ticks.filter(t => t !== null);
        const received = replies.length;
        if (!received) {
            return { received, responseRate: 0, average: null, range: null, fastest: null, slowest: null };
        }
        const min = Math.min(...replies);
        const max = Math.max(...replies);
        const mean = Math.round(replies.reduce((a, b) => a + b, 0) / received);
        return {
            received, responseRate: received / times.length * 100,
            average: (mean / 10).toFixed(1),
            range: received > 1 ? ((max - min) / 10).toFixed(1) : null,
            fastest: ticks.indexOf(min), slowest: ticks.indexOf(max)
        };
    }

    unavailable(ip) {
        const reason = ip === '192.168.1.100'
            ? '自分のPCです。この教材ではPC自身への通信を扱いません。'
            : '教材に経路が登録されていません。相手への送信はしていません。';
        return { type: 'error', text: ip + ' は' + reason, failed: true };
    }

    // ping コマンド (AsyncGenerator)
    async *ping(domain) {
        if (!domain) {
            yield { type: 'error', text: 'ドメイン名が指定されていません', failed: true };
            yield { type: 'info', text: '使い方: ping <ドメイン名>' };
            yield { type: 'info', text: '例: ping school.example' };
            return;
        }

        // URL形式チェック
        const check = this.checkAndSuggestDomain(domain, 'ping');
        if (check.hasError) {
            for (const item of check.results) {
                yield Object.assign({}, item, { failed: true });
            }
            return;
        }

        yield { type: 'command', text: `$ ping ${domain}` };

        // IP直接指定か、DNSから検索
        const isIpAddress = /^(\d{1,3}\.){3}\d{1,3}$/.test(domain);
        const ip = isIpAddress ? domain : this.lookup(domain);

        if (!ip) {
            yield { type: 'error', text: `${domain} の名前解決に失敗しました。宛先に ping を送信していません。`, failed: true, lookupFailed: true };
            return;
        }

        const routes = this.routeFor(domain, ip);
        if (!routes) {
            yield this.unavailable(ip);
            return;
        }
        // 公園では完了するたびに応答数を変える。配列の値は時間切れになる icmp_seq。
        const patterns = [[2], [0, 3], [0, 1, 3]];
        const park = ip === '192.0.2.3';
        const timeouts = park ? patterns[this.parkRun] : [];
        yield {
            type: 'info',
            text: `PING ${domain} (${ip}): 56 data bytes`,
            pingHeader: { domain, ip, routes }
        };

        const times = [];
        const baseTime = 15;
        for (let i = 0; i < 4; i++) {
            await this.sleep(i === 0 ? 400 : 700);
            if (this.isAborted) return;

            if (ip === '192.0.2.99' || timeouts.includes(i)) {
                times.push(null);
                yield {
                    type: 'warning',
                    text: `icmp_seq=${i} 応答なし（時間切れ）`,
                    pingStep: { seq: i, ip, time: null }
                };
                continue;
            }

            const time = (baseTime + Math.random() * 8).toFixed(1);
            times.push(time);
            // 同じ経路を戻る応答では、初期TTL 64から中継ルーター数を引く。
            const ttl = 64 - (routes.length - 1);
            yield {
                type: 'success',
                text: `64 bytes from ${ip}: icmp_seq=${i} ttl=${ttl} time=${time} ms`,
                pingStep: { seq: i, ip, ttl, time }
            };
        }

        if (this.isAborted) return;
        if (park) this.parkRun = (this.parkRun + 1) % patterns.length;
        const summary = this.summarizePing(times);
        yield {
            type: summary.received ? 'success' : 'warning',
            text: `${times.length} packets transmitted, ${summary.received} packets received, ${100 - summary.responseRate}% packet loss`,
            pingRecord: { domain, ip, times, ...summary }
        };
    }

    // traceroute コマンド (AsyncGenerator)
    async *traceroute(domain) {
        if (!domain) {
            yield { type: 'error', text: 'ドメイン名が指定されていません', failed: true };
            yield { type: 'info', text: '使い方: traceroute <ドメイン名>' };
            yield { type: 'info', text: '例: traceroute school.example' };
            return;
        }

        // URL形式チェック
        const check = this.checkAndSuggestDomain(domain, 'traceroute');
        if (check.hasError) {
            for (const item of check.results) {
                yield Object.assign({}, item, { failed: true });
            }
            return;
        }

        yield { type: 'command', text: `$ traceroute ${domain}` };

        // IP直接指定か、DNSから検索
        const isIpAddress = /^(\d{1,3}\.){3}\d{1,3}$/.test(domain);
        const ip = isIpAddress ? domain : this.lookup(domain);

        if (!ip) {
            yield { type: 'error', text: `traceroute: ${domain}: Name or service not known（名前解決に失敗。教材の名前を確認してください）`, failed: true };
            return;
        }

        const routes = this.routeFor(domain, ip);
        if (!routes) {
            yield this.unavailable(ip);
            return;
        }

        // 最初のヘッダー行は即時 yield (0ms)
        yield {
            type: 'info',
            text: `traceroute to ${domain} (${ip}), 30 hops max, 60 byte packets`,
            tracerouteHeader: {
                domain, ip,
                routes: routes.map(hop => hop.traceSilent || hop.ip === '192.0.2.99'
                    ? { name: '応答なし', ip: null, time: null } : hop)
            }
        };

        for (let i = 0; i < routes.length; i++) {
            // ホップ行出力前の通信遅延 (パケット飛行時間 400ms と同期)
            await this.sleep(400);
            if (this.isAborted) return;

            const hop = routes[i];
            if (hop.traceSilent || hop.ip === '192.0.2.99') {
                yield {
                    type: 'warning', text: `${i + 1}  *  *  *  時間内に応答なし`,
                    hopData: { ip: null, name: null, time: null, times: [null, null, null] },
                    hopIndex: i, totalHops: routes.length
                };
                continue;
            }
            const baseTime = hop.time ?? (i + 1) * 6;
            const time1 = (baseTime + Math.random() * 1.5).toFixed(3);
            const time2 = (baseTime + Math.random() * 1.5).toFixed(3);
            const time3 = (baseTime + Math.random() * 1.5).toFixed(3);

            yield {
                type: 'success',
                text: `${i + 1}  ${hop.name} (${hop.ip})  ${time1} ms  ${time2} ms  ${time3} ms`,
                hopData: { ip: hop.ip, name: hop.name, time: baseTime, times: [time1, time2, time3] },
                hopIndex: i,
                totalHops: routes.length
            };
        }
    }

    // ipconfig コマンド (AsyncGenerator)
    async *ipconfig() {
        yield { type: 'command', text: `$ ipconfig` };

        await this.sleep(100);
        if (this.isAborted) return;

        yield { type: 'info', text: 'Windows IP Configuration' };
        yield { type: 'info', text: '(※学習用の架空のネットワーク構成です)' };
        yield { type: 'success', text: '' };
        yield { type: 'success', text: 'Ethernet adapter ローカル エリア接続:' };
        yield { type: 'success', text: '   IPv4 アドレス . . . . . . . . . . . : 192.168.1.100' };
        yield { type: 'success', text: '   サブネット マスク . . . . . . . . . : 255.255.255.0' };
        yield { type: 'success', text: '   デフォルト ゲートウェイ . . . . . . : 192.168.1.1' };
        yield { type: 'success', text: '   DNS サーバー. . . . . . . . . . . . : 192.0.2.53' };
        yield { type: 'success', text: '                                         8.8.8.8' };
    }

    // route コマンド (AsyncGenerator: 距離ベクトル型ルーティングテーブル表示)
    async *route(domain) {
        if (!domain) {
            // 引数なし: あなたのPCの経路表を表示
            yield { type: 'command', text: '$ route' };
            yield { type: 'info', text: '【あなたのPC (192.168.1.100) の経路表】' };
            yield { type: 'info', text: '宛先                  距離      次ホップ', columns: ['宛先', '距離', '次ホップ'] };
            yield { type: 'info', text: '--------------------------------------------' };

            const pcTableObj = this.routingTables['pc'] || (typeof DEFAULT_ROUTING_TABLES !== 'undefined' ? DEFAULT_ROUTING_TABLES['pc'] : null);
            if (pcTableObj && Array.isArray(pcTableObj.table)) {
                for (const entry of pcTableObj.table) {
                    const destPad = entry.dest.padEnd(22, ' ');
                    const distPad = this.padDisplay(entry.dist, 10);
                    yield { type: 'success', text: `${destPad}${distPad}${entry.nextHop}`, columns: [entry.dest, entry.dist, entry.nextHop] };
                }
            }
            yield { type: 'info', text: '--------------------------------------------' };
            yield { type: 'info', text: '距離: 0=自身, 1=直接接続, 2以上=経由ホップ数, まだ不明=未学習' };
            yield { type: 'info', text: '特定ドメインへの転送を確認するには: route school.example' };
            return;
        }

        // URL形式チェック
        const check = this.checkAndSuggestDomain(domain, 'route');
        if (check.hasError) {
            for (const item of check.results) {
                yield Object.assign({}, item, { failed: true });
            }
            return;
        }

        yield { type: 'command', text: `$ route ${domain}` };

        // IP直接指定か、DNSから検索
        const isIpAddress = /^(\d{1,3}\.){3}\d{1,3}$/.test(domain);
        const ip = isIpAddress ? domain : this.lookup(domain);

        if (!ip) {
            yield { type: 'error', text: `route: ${domain}: Name or service not known（名前解決に失敗。教材の名前を確認してください）`, failed: true };
            return;
        }

        const routes = this.routeFor(domain, ip);
        if (!routes) {
            yield this.unavailable(ip);
            return;
        }

        yield {
            type: 'info',
            text: `宛先: ${domain} (${ip}) への経路と各ルータの経路表:`,
            tracerouteHeader: { domain, ip, routes }
        };

        for (const [index, next] of routes.entries()) {
            await this.sleep(index === 0 ? 300 : 400);
            if (this.isAborted) return;
            const sender = routes[index - 1];
            const { table, selected } = this.forwardingTable(sender?.ip || 'pc', ip, next.ip, routes.length - index);
            const title = sender ? `[ホップ ${index}] ${sender.name} (${sender.ip})` : '[送信元] あなたのPC (192.168.1.100)';
            yield { type: 'info', text: '\n' + title };
            yield { type: 'info', text: '宛先                  距離      次ホップ', columns: ['宛先', '距離', '次ホップ'] };
            for (const entry of table) {
                yield {
                    type: 'success',
                    text: entry.dest.padEnd(22, ' ') + this.padDisplay(entry.dist, 10) + entry.nextHop,
                    columns: [entry.dest, entry.dist, entry.nextHop],
                    selected: entry === selected
                };
            }
            const rule = selected.dest === '0.0.0.0/0' ? 'デフォルトルート' : '一致する経路';
            const action = index === routes.length - 1 ? '直接届ける' : '転送';
            yield {
                type: 'success',
                text: `転送判断: ${rule} ${selected.dest} → ${next.ip} へ${action}`,
                hopData: { ip: next.ip, name: next.name, dest: selected.dest, from: sender?.ip || 'PC' },
                hopIndex: index, totalHops: routes.length
            };
        }

        await this.sleep(300);
        if (this.isAborted) return;

        yield { type: 'info', text: `\n目的地 ${domain} (${ip}) にパケットが到着しました（転送完了）` };
    }

    // 経路表のうち宛先に一致する最も具体的な行を選ぶ。
    forwardingTable(router, target, nextHop, remaining) {
        const table = [...(this.routingTables[router]?.table || [])];
        const number = ip => ip.split('.').reduce((n, octet) => n * 256 + Number(octet), 0);
        let selected;
        let longest = -1;
        for (const entry of table) {
            if (entry.nextHop === '-' || entry.nextHop === '自身') continue;
            const [network, length = '32'] = entry.dest.split('/');
            const size = 2 ** (32 - Number(length));
            if (Number(length) > longest && Math.floor(number(network) / size) === Math.floor(number(target) / size)) {
                selected = entry;
                longest = Number(length);
            }
        }
        // 表を省略した教材では、想定経路に対応する個別の転送先を表にも補う。
        const direct = remaining === 1;
        if (!selected || (selected.nextHop !== nextHop && !(direct && selected.nextHop === '直接接続'))) {
            selected = { dest: target + '/32', dist: remaining, nextHop: direct ? '直接接続' : nextHop };
            table.unshift(selected);
        }
        return { table, selected };
    }

    // clear コマンド (AsyncGenerator)
    async *clear() {
        yield { type: 'clear', text: '' };
    }

    // help コマンド (AsyncGenerator)
    async *help() {
        yield { type: 'command', text: '$ help' };
        yield { type: 'info', text: '利用可能なコマンド:' };
        yield { type: 'success', text: '  nslookup <domain>  - ドメイン名からIPアドレスを調べる' };
        yield { type: 'success', text: '  ping <domain>      - 応答の有無と往復時間を調べる' };
        yield { type: 'success', text: '  traceroute <domain> - パケットの経路を追跡する' };
        yield { type: 'success', text: '  ipconfig           - 自分のIPアドレスを表示する' };
        yield { type: 'success', text: '  route [domain]     - 経路表（ルーティングテーブル）の表示' };
        yield { type: 'success', text: '  clear              - コンソールをクリアする' };
        yield { type: 'success', text: '  help               - このヘルプを表示する' };
    }

    // コマンド実行
    // URLからドメイン名を抽出
    extractDomain(input) {
        let domain = input
            .replace(/^https?:\/\//, '')  // プロトコルを削除
            .replace(/^www\./, '')         // wwwを削除
            .replace(/\/.*$/, '')          // パス以降を削除
            .replace(/:\d+$/, '')          // ポート番号を削除
            .trim();
        return domain;
    }

    // 入力を正規化して修正案を提示
    checkAndSuggestDomain(input, command) {
        const original = input;
        const domain = this.extractDomain(input);
        
        // URL形式が検出された場合
        if (domain !== original) {
            return {
                hasError: true,
                results: [
                    { type: 'error', text: `URL形式では実行できません: ${original}` },
                    { type: 'info', text: '' },
                    { type: 'info', text: '正しい形式はドメイン名のみです：' },
                    { type: 'success', text: `   ${command} ${domain}` },
                    { type: 'info', text: '' },
                    { type: 'info', text: 'コマンドを修正して再度実行してください。' }
                ]
            };
        }
        
        return { hasError: false, results: [] };
    }

    // メイン実行 (AsyncGenerator: 1行できるたびに即時 yield、かつ await 時に配列としても解決可能)
    execute(commandLine) {
        const gen = this._executeGenerator(commandLine);
        gen.then = (onResolve, onReject) => {
            return (async () => {
                const results = [];
                for await (const item of this._executeGenerator(commandLine)) {
                    results.push(item);
                }
                const hasError = results.some(r => r.type === 'error' || r.failed);
                results.ok = !hasError;
                return results;
            })().then(onResolve, onReject);
        };
        return gen;
    }

    async *_executeGenerator(commandLine) {
        this.resetAbort();
        const parts = commandLine.trim().split(/\s+/);
        const command = parts[0] ? parts[0].toLowerCase() : '';
        const arg = (parts[1] || '').toLowerCase();
        const takesTarget = ['nslookup', 'ping', 'traceroute', 'tracert', 'route'].includes(command);
        if (parts.length > (takesTarget ? 2 : 1)) {
            yield { type: 'error', text: '引数が多すぎます。コマンドは1行ずつ入力してください。', failed: true };
            return;
        }
        if (takesTarget && /^[0-9.]+$/.test(arg)) {
            const octets = arg.split('.');
            if (octets.length !== 4 || octets.some(value => !/^(0|[1-9]\d{0,2})$/.test(value) || Number(value) > 255)) {
                yield { type: 'error', text: 'IPv4アドレスは0〜255の整数4つをドットで区切ってください。', failed: true };
                return;
            }
        }

        switch (command) {
            case 'nslookup':
                yield* this.nslookup(arg);
                break;

            case 'ping':
                yield* this.ping(arg);
                break;

            case 'traceroute':
            case 'tracert':
                yield* this.traceroute(arg);
                break;

            case 'ipconfig':
            case 'ifconfig':
            case 'whoami':
                yield* this.ipconfig();
                break;

            case 'route':
                yield* this.route(arg);
                break;

            case 'clear':
            case 'cls':
                yield* this.clear();
                break;

            case 'help':
            case '?':
                yield* this.help();
                break;

            default:
                yield { type: 'error', text: `'${command}' は認識されていません`, failed: true };
                yield { type: 'info', text: '利用可能なコマンド: nslookup, ping, traceroute, ipconfig, route, clear, help' };
                yield { type: 'info', text: '詳しくは「help」と入力してください' };
                break;
        }
    }

    // 後方互換・一括取得ヘルパー (テスト等用)
    async executeAll(commandLine) {
        const results = [];
        for await (const line of this._executeGenerator(commandLine)) {
            results.push(line);
        }
        const hasError = results.some(r => r.type === 'error' || r.failed);
        results.ok = !hasError;
        return results;
    }
}
