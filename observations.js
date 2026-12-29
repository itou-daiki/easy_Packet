// 比較の元データは、コンソールに残っている完了行だけ。復元や500行の制限もログと共有する。
class PacketReadings {
    constructor(output) {
        this.output = output;
        this.reading = document.getElementById('reading');
        this.comparison = document.getElementById('comparison');
        this.retry = document.getElementById('retry-ping');
        this.ping = document.getElementById('same-ping');
        this.trace = document.getElementById('same-trace');
        this.dns = document.getElementById('same-dns');
    }

    show(message = '', target = '', command = '') {
        this.reading.textContent = message;
        this.retry.hidden = command !== 'retry';
        this.selectedIp = null;
        this.ping.hidden = !target;
        this.trace.hidden = !target || ['traceroute', 'tracert'].includes(command);
        this.dns.hidden = !target || command === 'nslookup' || /^[\d.]+$/.test(target);
        this.ping.textContent = command === 'ping' ? 'もう一度測る' : '同じ宛先に ping';
        this.ping.dataset.next = 'ping ' + target;
        this.trace.dataset.next = 'traceroute ' + target;
        this.dns.dataset.next = 'nslookup ' + target;
        this.comparison.hidden = true;
    }

    // 宛先が間に挟まっても、同じIPの完了した2件だけを照合する。
    records() {
        if (!this.selectedIp) return [];
        return Array.from(this.output.children, line => line.pingRecord)
            .filter(record => record?.ip === this.selectedIp).slice(-2);
    }

    difference(current, previous) {
        if (!current.received) return '4回とも応答なし。往復時間の平均は求められません。';
        const spread = current.received === 1
            ? '応答は1回だけなので、時間のばらつきは分かりません。'
            : `今回の最長と最短の差は ${current.range} ms。`;
        if (!previous || previous.average === null) return spread;
        const delta = Number(current.average) - Number(previous.average);
        if (!delta && current.received !== previous.received) {
            return spread + `\n表示した平均は同じで、応答の割合は${previous.responseRate}%から${current.responseRate}%に変わりました。`;
        }
        if (!delta) return spread + '\n表示した平均は前回と同じです。';
        return spread + `\n平均は前回より ${Math.abs(delta).toFixed(1)} ms${delta > 0 ? '長い' : '短い'}です。`;
    }

    compare(ip) {
        this.selectedIp = ip;
        const records = this.records();
        const current = records.at(-1);
        this.comparison.hidden = !current;
        if (!current) return;
        const title = document.getElementById('comparison-heading');
        title.textContent = `ping の往復時間（ms）　${current.ip}`;
        const body = this.comparison.querySelector('tbody');
        body.replaceChildren();
        for (const record of records) {
            const row = body.insertRow();
            const label = document.createElement('th');
            label.scope = 'row';
            label.textContent = record === current ? '今回' : '前回';
            row.append(label);
            for (const value of record.times) {
                const cell = row.insertCell();
                cell.textContent = value ?? '応答なし';
                if (value === null) cell.className = 'no-time';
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
            text += ' 往復時間だけでは、経路が変わったか、どこで時間がかかったかは分かりません。';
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
            const record = line.pingRecord;
            if (!record || records.includes(record)) return line.textContent;
            return line.textContent + '\n' + record.domain + '　' + this.summaryText(record);
        }).join('\n');
        const current = records.at(-1);
        if (!current) return body;
        const rows = records.map(r => {
            const values = r.times.map(t => t ?? '応答なし').join(' / ');
            return `${r === current ? '今回' : '前回'}　${r.domain}　${values}　${this.summaryText(r)}`;
        });
        return [body, `\nping の比較　${current.ip}　往復時間（ms）・完了分のみ`, ...rows,
            this.difference(current, records.at(-2))].join('\n');
    }
}
