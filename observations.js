// 比較の元データは、コンソールに残っている完了行だけ。復元や500行の制限もログと共有する。
class PacketReadings {
    constructor(output, visualizer) {
        this.visualizer = visualizer;
        this.visualizer.onLeg = phase => this.showLeg(phase);
        this.output = output;
        this.review = document.getElementById('review');
        this.saved = document.getElementById('saved');
        this.path = document.getElementById('path');
        this.reading = document.getElementById('reading');
        this.comparison = document.getElementById('comparison');
        this.retry = document.getElementById('retry-ping');
        this.edit = document.getElementById('edit-command');
        this.ping = document.getElementById('same-ping');
        this.trace = document.getElementById('same-trace');
        this.route = document.getElementById('same-route');
        this.dns = document.getElementById('same-dns');
    }

    static key = 'easyPacket.saved.v1';

    view() {
        return { id: this.current?.id, step: this.step };
    }

    // 実行、履歴選択、保存時点への復帰で同じ試行から図とラベルを作る。
    setTrial(trial, status, running = false) {
        this.highlight?.classList.remove('active-step');
        this.highlight = null;
        this.step = null;
        this.compareId = undefined;
        document.querySelector('.trial').hidden = !trial;
        const badge = document.getElementById('trial-state');
        badge.textContent = status;
        badge.dataset.state = trial?.error || trial?.stopped ? 'warning' : status === '過去' ? 'past' : 'current';
        document.getElementById('pending').textContent = running ? '#' + trial.id + ' ' + trial.command : '';
        for (const btn of document.querySelectorAll('.commands-area button')) {
            if (btn.dataset.cmd === trial?.command) btn.setAttribute('aria-current', 'true');
            else btn.removeAttribute('aria-current');
        }
        this.flow(trial);
    }

    flow(trial, index = null, liveStep = null) {
        const { type, ping, hops, route, stopped, error, dns } = trial || {};
        const lookup = type === 'nslookup' && (!error || dns);
        const local = !!trial && !lookup && !route;
        const sending = !local && !stopped;
        const trace = type === 'traceroute';
        const forward = type === 'route';
        const time = liveStep ? liveStep.time : ping?.times[index];
        const hop = liveStep || hops?.[index] || hops?.at(-1);
        let reply = sending && !forward;
        if (trace) reply = reply && hop?.time != null;
        if (type === 'ping') reply = reply && (index === null ? ping?.received > 0 : time != null);
        this.visualizer.flow = {
            dns: lookup, local, reply, idle: !sending,
            from: forward && index !== null ? index : 0,
            to: (trace || forward) && index !== null ? index + 1 : undefined
        };
        const sendKey = document.getElementById('send-key');
        const replyKey = document.getElementById('reply-key');
        sendKey.hidden = !sending;
        sendKey.textContent = lookup ? '問い合わせ' : forward ? '転送' : '送信';
        replyKey.hidden = !reply;
        replyKey.textContent = lookup ? 'DNSの回答' : '応答';
        let detail = '経路と図の速さは教材の想定です';
        if (stopped) detail = '中止した試行は比較に含みません';
        else if (trial?.inputError) detail = '入力エラー・未送信';
        else if (local) detail = error ? '送信先の経路は表示できません' : 'PC上の操作';
        else if (lookup) detail = '問い合わせ先はDNSサーバーです';
        else if (forward) detail = index === null ? '機器ごとの転送先' : (index + 1) + '番へ転送';
        else if (trace && route) {
            const number = index === null ? route.length : index + 1;
            detail = hop ? number + '番から' + (reply ? '応答あり' : '応答なし') : 'PCから順に確認';
        } else if (index !== null) {
            detail = (index + 1) + '回目　' + (reply ? '往復 ' + time + ' ms' : '応答なし（時間切れ）');
        } else if (ping) detail = reply ? '想定経路です。表から各回を選べます' : '4回とも応答なし';
        this.leg = { reply, detail, forward, lookup,
            prefix: index === null ? '' : (index + 1) + (trace ? '番　' : '回目　') };
        this.showLeg(null);
    }

    // 動いている間は、応答が到着する前に確定時間を見せない。
    showLeg(phase) {
        const { reply, detail, forward, lookup, prefix } = this.leg;
        if (forward) {
            document.getElementById('leg-detail').textContent = detail;
            return;
        }
        const received = reply && phase !== 'send';
        this.visualizer.flow.reply = received;
        document.getElementById('reply-key').hidden = !received;
        const message = phase === 'send' ? (lookup ? 'DNSに問い合わせ中' : '送信中')
            : lookup ? 'DNSから回答中' : '応答がPCに戻る途中です';
        document.getElementById('leg-detail').textContent = phase ? prefix + message : detail;
    }

    // 過去のセルを選んだときは、その時点の宛先・図・ログも一緒に切り替える。
    inspect(id, index, focus = true) {
        this.visualizer.clearPackets();
        if (id !== this.current?.id) this.present(id, this.visualizer, true);
        const trial = this.current;
        if (!trial || trial.id !== id || trial.stopped || trial.error || !Number.isInteger(index)
            || index < 0 || index >= (trial.ping?.times ?? trial.hops).length) return;
        this.step = index;
        this.markStep(trial.ping ? 'ping' : 'path', index);
        this.stepText = document.getElementById('leg-detail').textContent;
        if (focus) {
            this.highlight.querySelector('button').focus({preventScroll: true});
            const area = document.querySelector('.visualization-area');
            if (area.getBoundingClientRect().top < 0) area.scrollIntoView({ block: 'start' });
        }
    }

    begin(trial) {
        const { type } = trial;
        this.setTrial(trial, '実行中', true);
        this.visualizer.drawStaticNetwork();
        // 古い結果が戻らないよう、保存した後に新たな実行・消去をしたら保存点を破棄。
        try { sessionStorage.removeItem(PacketReadings.key); } catch { /* 保存不可でも実習は続ける */ }
        this.saved.textContent = '';
        this.output.querySelector('.viewing')?.classList.remove('viewing');
        this.review.closest('label').hidden = true;
        this.current = null;
        this.show({
            nslookup: '名前解決　DNSにIPアドレスを問い合わせています。',
            ping: '応答時間　送信してから返事が届くまでの時間を調べます。',
            traceroute: '経路　PCに近い機器から順にたどります。',
            route: '転送判断　各機器が次に渡す相手を調べます。'
        }[type]);
    }

    remember(parkRun) {
        const lines = Array.from(this.output.children, line => ({ entry: line.entry, trial: line.trial }));
        try {
            sessionStorage.setItem(PacketReadings.key, JSON.stringify({ lines, ...this.view(), parkRun }));
            this.saved.textContent = `履歴を保存しました${this.current ? '（表示は #' + this.current.id + '）' : ''}。次の実行・消去まで再読み込みで復元できます。`;
        } catch {
            this.saved.textContent = '再読み込みでは復元できません。保存したテキストを確認してください。';
        }
    }

    restore(app) {
        try {
            const state = JSON.parse(sessionStorage.getItem(PacketReadings.key));
            if (!Array.isArray(state?.lines) || !state.lines.length || state.lines.length > 500) return false;
            for (const { entry, trial } of state.lines) {
                app.printLine(entry);
                if (trial) {
                    this.output.lastElementChild.trial = trial;
                    app.serial = trial.id;
                }
            }
            app.simulator.parkRun = state.parkRun;
            this.present(state.id, app.visualizer, true);
            if (state.step != null) this.inspect(state.id, state.step, false);
            app.saveLog.disabled = false;
            this.saved.textContent = `保存時の記録${this.current ? ' #' + this.current.id : ''} を復元しました。新たな送信はありません。`;
            return true;
        } catch {
            this.output.replaceChildren();
            this.show();
            this.review.closest('label').hidden = true;
            app.visualizer.resetDisplay();
            return false;
        }
    }

    // 宛先を再検索せず、選んだ時点の経路・結果をまとめて描画する。
    present(id, visualizer, scroll = false) {
        const ends = Array.from(this.output.children).filter(line => line.trial);
        const end = ends.find(line => line.trial.id === id) || ends.at(-1);
        visualizer.resetDisplay();
        this.show();
        this.current = end?.trial;
        this.review.closest('label').hidden = !end;
        if (!end) {
            this.setTrial(null, '教材の経路例');
            visualizer.drawStaticNetwork();
            return;
        }
        const { type, route, domain, ping, ip, hops, error, stopped, dns } = this.current;
        this.review.replaceChildren(...ends.map(({trial: t}) =>
            new Option(`#${t.id}  ${t.command}  ${t.time}${t.stopped ? '（中止）' : t.error ? '（失敗）' : ''}`, t.id)));
        this.review.value = this.current.id;
        if (scroll) {
            this.output.querySelector('.viewing')?.classList.remove('viewing');
            end.classList.add('viewing');
            const bounds = end.getBoundingClientRect();
            this.output.scrollTop += bounds.bottom - this.output.getBoundingClientRect().bottom + 10;
        }
        const position = end === ends.at(-1) ? '最新' : '過去';
        this.setTrial(this.current, position + (stopped ? '・中止' : error ? '・失敗' : ''));
        visualizer.dns = dns;
        visualizer.setupRoute(route);
        if (stopped) {
            this.show(stopped, ip ? domain : '', type);
            this.compare(ip);
            return;
        }
        if (error) {
            this.show(error);
            this.edit.hidden = false;
            const { correction, inputError } = this.current;
            if (correction || (!inputError && ['ping', 'nslookup', 'traceroute', 'route'].includes(type))) {
                this.retry.hidden = false;
                this.retry.dataset.next = correction || type + ' school.example';
                this.retry.textContent = correction ? correction + ' を実行' : 'school.example で試す';
            }
            return;
        }
        if (ping) {
            const target = domain === ip ? 'IPアドレスを直接指定' : domain;
            const { received, times } = ping;
            let message = `${target}　time は送信から応答までの往復時間です。`;
            if (!received) {
                message = `${target}　${domain === ip ? '指定したIPから返事が届きません。' : '名前解決は成功しました。'}`;
            } else if (received < times.length) {
                message = `${target}　${times.length}回中${received}回が応答。平均は${received}回分。`;
            }
            const previous = ends.map(line => line.trial.ping)
                .findLast(record => record?.domain === domain && record.id < ping.id);
            if (previous && previous.ip !== ip) {
                message += ` 同じ名前でも #${previous.id} は ${previous.ip} なので比較から外しました。`;
            }
            this.show(message, domain, type);
            if (ends.some(line => line.trial.id > ping.id && line.trial.ping?.ip === ip)) {
                this.compareId = ping.id;
                this.ping.textContent = '#' + ping.id + ' と再比較';
            }
        } else if (hops.length) {
            this.showPath(this.current);
        } else if (type === 'nslookup') {
            this.show(`名前解決　${domain} → ${ip}。DNSからの回答です。相手の応答は ping で確かめます。`, domain, type);
        } else if (type === 'route') {
            this.show('PCの経路表　宛先に合う個別の経路がなければ、既定の次ホップへ渡します。');
        } else if (['ipconfig', 'ifconfig', 'whoami'].includes(type)) {
            this.show('教材のPCは 192.168.1.100。外のネットワークへは、まず 192.168.1.1 に渡します。');
        }
        this.compare(ip);
        if (ip) visualizer.enableReplay({ type, route, hops, times: ping?.times });
    }

    showPath({ type, domain, ip, hops }) {
        const forward = type === 'route';
        const gaps = hops.flatMap((hop, index) => hop.time === null ? [index + 1] : []);
        let message = `経路　${domain} まで${hops.length}ホップ。各行はPCとの往復時間です。足し合わせません。`;
        if (forward) {
            message = '転送判断　宛先に合う最も具体的な行を選び、次の機器に渡します。';
        } else if (hops.at(-1).time === null) {
            message = '目的地からは時間内に応答なし。停止しているとは断定できません。';
        } else if (gaps.length) {
            message = `${gaps.join('、')}番は応答なし。目的地からは応答があります。途中で通信が止まったとは言えません。`;
        }
        this.show(message, domain, type);
        this.path.hidden = false;
        this.path.caption.textContent = forward ? `転送のモデル　宛先 ${ip}` : `経路の記録　宛先 ${ip}`;
        const head = this.path.tHead.rows[0];
        head.replaceChildren();
        for (const title of forward ? ['転送元', '選んだ宛先', '次の機器'] : ['番号', '応答したIP', '往復時間（ms）3回分']) {
            const th = document.createElement('th');
            th.scope = 'col';
            th.textContent = title;
            head.append(th);
        }
        const body = this.path.tBodies[0];
        body.replaceChildren();
        for (const [i, hop] of hops.entries()) {
            const row = body.insertRow();
            if (forward) {
                for (const value of [hop.from, hop.dest, hop.ip]) row.insertCell().textContent = value;
            } else {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = i + 1;
                button.setAttribute('aria-label', (i + 1) + '番までの通信を図で見る');
                button.setAttribute('aria-pressed', 'false');
                button.addEventListener('click', () => this.inspect(this.current.id, i));
                row.insertCell().append(button);
                if (hop.time === null) row.className = 'no-time';
                row.insertCell().textContent = hop.ip ?? '応答なし';
                row.insertCell().textContent = hop.times.map(t => t ?? '＊').join('　');
            }
        }
    }

    markStep(kind, index) {
        this.highlight?.classList.remove('active-step');
        this.highlight?.querySelector('button')?.setAttribute('aria-pressed', 'false');
        if (!kind && this.step !== null) {
            kind = this.current.ping ? 'ping' : 'path';
            index = this.step;
        }
        this.highlight = kind === 'path' ? this.path.tBodies[0].rows[index]
            : kind === 'ping' ? this.comparison.querySelector('tbody tr:last-child')?.cells[index + 1] : null;
        this.highlight?.classList.add('active-step');
        this.highlight?.querySelector('button')?.setAttribute('aria-pressed', 'true');
        this.flow(this.current, index);
        this.visualizer.drawStaticNetwork();
    }

    show(message = '', target = '', command = '') {
        this.reading.textContent = message;
        document.getElementById('comparison-note').textContent = '';
        this.retry.hidden = true;
        this.edit.hidden = true;
        this.path.hidden = true;
        this.selectedIp = null;
        this.ping.hidden = !target;
        this.trace.hidden = !target || ['traceroute', 'tracert'].includes(command);
        this.route.hidden = !target || command !== 'traceroute';
        this.route.dataset.next = 'route ' + target;
        this.dns.hidden = !target || command === 'nslookup' || /^[\d.]+$/.test(target);
        this.ping.textContent = command === 'ping' ? 'もう一度測る' : '同じ宛先に ping';
        this.ping.dataset.next = 'ping ' + target;
        this.trace.dataset.next = 'traceroute ' + target;
        this.dns.dataset.next = 'nslookup ' + target;
        this.comparison.hidden = true;
    }

    // 選び直した基準は記録番号で固定する。削除やIPの変化で別の回にすり替えない。
    records() {
        if (!this.selectedIp) return [];
        const matches = Array.from(this.output.children, line => line.trial?.ping)
            .filter(record => record?.ip === this.selectedIp && record.id <= this.current.id);
        const latest = matches.at(-1);
        if (!latest?.compareId) return matches.slice(-2);
        const chosen = matches.find(r => r.id === latest.compareId);
        return chosen ? [chosen, latest] : [latest];
    }

    rowName(record, current) {
        if (record === current) return '今回';
        return current.compareId ? '選択' : '前回';
    }

    difference(current, previous) {
        const before = current.compareId ? '選択した #' + current.compareId : '前回';
        if (!current.received) return '4回とも応答なし。往復時間の平均は求められません。';
        const spread = current.received === 1
            ? '応答は1回だけなので、時間のばらつきは分かりません。'
            : `今回の最長と最短の差は ${current.range} ms。`;
        if (!previous || previous.average === null) return spread;
        const delta = Number(current.average) - Number(previous.average);
        if (!delta && current.received !== previous.received) {
            return spread + `\n表示した平均は同じで、応答の割合は${previous.responseRate}%から${current.responseRate}%に変わりました。`;
        }
        if (!delta) return spread + '\n表示した平均は' + before + 'と同じです。';
        const change = delta > 0 ? '長い' : '短い';
        const rate = current.received === previous.received ? '' : `　応答は${previous.responseRate}%から${current.responseRate}%へ。`;
        return spread + `\n平均は${before}より ${Math.abs(delta).toFixed(1)} ms${change}です。` + rate;
    }

    compare(ip) {
        this.selectedIp = ip;
        const records = this.records();
        const current = records.at(-1);
        this.comparison.hidden = !current;
        if (!current) return;
        if (current.compareId && records.length === 1) {
            document.getElementById('comparison-note').textContent = '#' + current.compareId + ' は同じIPの履歴にないため比較できません。';
        } else if (current.id !== this.current.id) {
            document.getElementById('comparison-note').textContent = 'この宛先の完了分のみ。表の「今回」は #' + current.id + ' です。';
        }
        const maxTime = Math.max(1, ...records.flatMap(r => r.times).filter(t => t !== null));
        const title = document.getElementById('comparison-heading');
        title.textContent = `ping の往復時間（ms）　${current.ip}`;
        document.getElementById('ping-source').replaceChildren(...records.map(record => {
            const source = document.createElement('span');
            source.textContent = `${this.rowName(record, current)} #${record.id} ${record.time}${record.domain === record.ip ? '' : ' ' + record.domain}`;
            return source;
        }));
        const body = this.comparison.querySelector('tbody');
        body.replaceChildren();
        for (const record of records) {
            const row = body.insertRow();
            const label = document.createElement('th');
            label.scope = 'row';
            label.textContent = this.rowName(record, current);
            row.append(label);
            for (const [index, value] of record.times.entries()) {
                const cell = row.insertCell();
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = value ?? '応答なし';
                button.setAttribute('aria-label', `#${record.id}　${index + 1}回目　${value === null ? '応答なし' : value + ' ms'}を図で見る`);
                button.setAttribute('aria-pressed', 'false');
                button.addEventListener('click', () => this.inspect(record.id, index));
                if (value === null) cell.className = 'no-time';
                else button.style.setProperty('--length', (100 * value / maxTime) + '%');
                cell.append(button);
            }
            const average = row.insertCell();
            if (record.received) {
                const count = document.createElement('small');
                count.textContent = `${record.received}回分`;
                average.append(record.average, count);
            } else {
                average.className = 'no-time';
                average.textContent = '算出不可';
            }
            const rate = document.createElement('small');
            rate.textContent = `${record.responseRate}%`;
            const responses = row.insertCell();
            responses.append(`${record.received}/${record.times.length}`, rate);
            responses.setAttribute('aria-label', `${record.times.length}回中${record.received}回、${rate.textContent}`);
        }
        document.getElementById('difference').textContent = this.difference(current, records.at(-2));
        const explain = document.getElementById('explain');
        explain.open = false;
        let text;
        if (current.average === null) {
            text = '時間内に返事が届きませんでした。返事をしない設定の機器もあり、相手が停止したとは断定できません。';
        } else {
            const { fastest, slowest, times, received } = current;
            if (received === 1) {
                text = `${fastest + 1}回目だけ応答があり、往復時間は ${times[fastest]} ms でした。`;
            } else if (fastest === slowest) {
                text = `応答のあった${received}回はすべて ${times[fastest]} ms でした。`;
            } else {
                text = `今回は${fastest + 1}回目の ${times[fastest]} ms が最短、${slowest + 1}回目の ${times[slowest]} ms が最長です。`;
            }
            text += ' 往復時間だけでは、行きと帰りに何 ms ずつかかったか、経路が変わったかは分かりません。';
        }
        explain.querySelector('p').textContent = text;
    }

    summaryText(r) {
        const average = r.received ? `平均（${r.received}回分）${r.average} ms` : '平均 算出不可';
        return `応答 ${r.times.length}回中${r.received}回（${r.responseRate}%）　${average}`;
    }

    exportLog() {
        const records = this.records();
        // 別の宛先や過去の測定も、完了行が残っていれば集計の根拠を保存する。
        const body = Array.from(this.output.children, line => {
            const record = line.trial?.ping;
            if (line.entry.columns) return line.entry.text;
            if (!record || records.includes(record)) return line.textContent;
            return line.textContent + '\n' + record.domain + '　' + this.summaryText(record);
        }).join('\n');
        const current = records.at(-1);
        const selected = this.current;
        const report = selected
            ? `${body}\n\n表示中　#${selected.id} ${selected.time}　${selected.command}\n${this.reading.textContent}`
            : body;
        const step = this.step == null ? '' : '\n' + this.stepText;
        if (!current) return report + step;
        const rows = records.map(r => {
            const values = r.times.map(t => t ?? '応答なし').join(' / ');
            return `${this.rowName(r, current)}　#${r.id} ${r.time}　${r.domain}　${values}　${this.summaryText(r)}`;
        });
        const note = document.getElementById('comparison-note').textContent;
        const basis = note ? '\n' + note : '';
        return [report + step + basis, `\nping の比較　${current.ip}　往復時間（ms）・完了分のみ`, ...rows,
            this.difference(current, records.at(-2))].join('\n');
    }
}
