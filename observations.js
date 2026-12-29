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
        const results = Array.from(this.output.children, line => line.pingRecord).filter(Boolean);
        const ip = this.selectedIp || results.at(-1)?.ip;
        return results.filter(record => record.ip === ip).slice(-2);
    }

    difference(current, previous) {
        if (current.average === null) return '4回送信・応答なし。往復時間は求められません。';
        const spread = `今回の最長と最短の差は ${current.range} ms。`;
        if (!previous || previous.average === null) return spread;
        const delta = Number(current.average) - Number(previous.average);
        if (!delta) return spread + '\n表示した平均は前回と同じです。';
        return spread + `\n平均は前回より ${Math.abs(delta).toFixed(1)} ms${delta > 0 ? '長い' : '短い'}です。`;
    }

    compare(ip = null) {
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
            for (const value of [...record.times, record.average]) {
                row.insertCell().textContent = value ?? '―';
            }
        }
        document.getElementById('difference').textContent = this.difference(current, records.at(-2));
        const explain = document.getElementById('explain');
        explain.open = false;
        let text;
        if (current.average === null) {
            text = '時間内に返事が届きませんでした。返事をしない設定の機器もあり、相手が停止したとは断定できません。';
        } else {
            const values = current.times.map(Number);
            const min = values.indexOf(Math.min(...values));
            const max = values.indexOf(Math.max(...values));
            text = min === max
                ? `今回は4回とも ${current.times[0]} ms でした。`
                : `今回は${min + 1}回目の ${current.times[min]} ms が最短、${max + 1}回目の ${current.times[max]} ms が最長です。`;
            text += ' 往復時間だけでは、経路が変わったか、どこで時間がかかったかは分かりません。';
        }
        explain.querySelector('p').textContent = text;
    }

    exportComparison() {
        const records = this.records();
        const current = records.at(-1);
        if (!current) return '';
        const rows = records.map(r => {
            const values = r.times.map(t => t ?? '応答なし').join(' / ');
            const average = r.average === null ? '算出不可' : r.average + ' ms';
            return `${r === current ? '今回' : '前回'}　${r.domain}　${values}　平均 ${average}`;
        });
        return [`\n\nping の比較　${current.ip}　往復時間（ms）・完了分のみ`, ...rows,
            this.difference(current, records.at(-2))].join('\n');
    }
}
