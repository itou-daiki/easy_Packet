// ネットワーク可視化
class NetworkVisualizer {
    // パケットが1区間（ノード間の線1本）を進むのにかける時間(ms)。
    // 授業で目で追えることを優先している。速すぎる／遅すぎると感じたらここを調整する。
    static MS_PER_SEGMENT = 280;
    // 経路が長いときに1回の移動が延びすぎないための上限(ms)。
    static MAX_ANIM_MS = 1800;
    // ping は 4 回繰り返すため、traceroute より少し速めにして全体が間延びしないようにする。
    static MS_PER_SEGMENT_PING = 180;

    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.packets = [];
        this.currentRoute = null; // 現在表示中の経路
        this.lastCommand = null; // 最後に実行したコマンド
        this.setupCanvas();
        this.drawStaticNetwork();
        this.generation = 0;
        this.framePending = false;
        this.setupReplayButton();
    }

    setupCanvas() {
        // Retinaディスプレイ対応
        const dpr = window.devicePixelRatio || 1;

        // 親コンテナ（.canvas-wrapper または .network-diagram）を測定
        // canvas 自身から測定するとフィードバックループ（F-1）になるため必ず親要素を測る
        const container = this.canvas.parentElement || this.canvas;
        let rectWidth = container.clientWidth;
        let rectHeight = container.clientHeight;

        // もしラッパーがなく .network-diagram を直接親にしている場合の余白・見出し考慮
        if (container.classList && container.classList.contains('network-diagram')) {
            const computed = window.getComputedStyle ? window.getComputedStyle(container) : {};
            const padX = parseFloat(computed.paddingLeft || 0) + parseFloat(computed.paddingRight || 0);
            const padY = parseFloat(computed.paddingTop || 0) + parseFloat(computed.paddingBottom || 0);
            const h2 = container.querySelector ? container.querySelector('h2') : null;
            const h2Height = h2 ? (h2.offsetHeight || 30) + 10 : 0;
            rectWidth = Math.max(100, rectWidth - padX);
            rectHeight = Math.max(100, rectHeight - padY - h2Height);
        } else if (!rectWidth || !rectHeight) {
            // clientWidth が取れない場合の getBoundingClientRect フォールバック
            const rect = container.getBoundingClientRect ? container.getBoundingClientRect() : { width: 800, height: 250 };
            rectWidth = rect.width;
            rectHeight = rect.height;
        }

        // 表示サイズの保持（CSS ピクセル）
        this.width = Math.max(100, rectWidth);
        this.height = Math.max(100, rectHeight);

        // CSSスタイルはパーセント指定（固定）
        this.canvas.style.width = '100%';
        this.canvas.style.height = '100%';

        // バッキングストアのピクセル数を設定
        this.canvas.width = Math.round(this.width * dpr);
        this.canvas.height = Math.round(this.height * dpr);

        // scale() 累積を構造的に排除するため setTransform を使用
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    setupReplayButton() {
        const replayBtn = document.createElement('button');
        replayBtn.id = 'replay-animation';
        this.replayBtn = replayBtn;
        replayBtn.textContent = '図を再生';
        replayBtn.title = '同じ通信を図だけで再生します。記録は増えません。';
        replayBtn.className = 'replay-btn';
        replayBtn.style.display = 'none';
        replayBtn.onclick = () => this.replaying ? this.clearPackets() : this.replayLastAnimation();
        
        const parent = document.querySelector('.diagram-header') || document.querySelector('.canvas-wrapper');
        if (parent) {
            parent.appendChild(replayBtn);
        }
    }

    async replayLastAnimation() {
        if (!this.lastCommand) return;
        this.clearPackets();
        const generation = this.generation;
        this.replaying = true;
        this.replayBtn.classList.add('playing');
        this.replayBtn.textContent = '再生を止める';
        try {
            await this.executeAnimation(this.lastCommand);
        } finally {
            if (generation === this.generation) this.endReplay();
        }
    }

    endReplay() {
        this.replaying = false;
        this.replayBtn.classList.remove('playing');
        this.replayBtn.textContent = '図を再生';
        this.onStep?.();
    }

    resetDisplay() {
        this.clearPackets();
        this.dns = null;
        this.flow = null;
        this.setupRoute(null);
        this.lastCommand = null;
        this.replayBtn.style.display = 'none';
    }

    enableReplay(commandData) {
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        this.lastCommand = commandData;
        this.replayBtn.style.display = 'inline-flex';
    }

    executeAnimation(commandData) {
        if (commandData.failed) return this.animateFailure();
        if (commandData.type === 'nslookup') return this.animateNslookup();
        if (commandData.type === 'ping') return this.replayPing(commandData);
        if (commandData.type === 'route') return this.animateTraceroute(commandData, true);
        if (commandData.type === 'traceroute') return this.animateTraceroute(commandData);
    }

    async replayPing({ route, times }) {
        const generation = this.generation;
        for (const [index, time] of times.entries()) {
            if (generation !== this.generation) break;
            this.replayBtn.textContent = `再生を止める（${index + 1}/${times.length}）`;
            this.onStep?.('ping', index);
            await this.animatePingStep(route, time !== null);
        }
    }

    animateFailure() {
        // 入力・名前解決の失敗で宛先へ向かうパケットを描かない。
        this.clearPackets();
    }

    // 同じ図形を各フレームで使い回す。機器は64単位の正方形を基準に描く。
    static paths = new Map();

    glyph(d, fill, stroke, width = 2.6) {
        const paths = NetworkVisualizer.paths;
        if (!paths.has(d)) paths.set(d, new Path2D(d));
        if (fill) {
            this.ctx.fillStyle = fill;
            this.ctx.fill(paths.get(d));
        }
        if (stroke) {
            this.ctx.lineWidth = width;
            this.ctx.strokeStyle = stroke;
            this.ctx.stroke(paths.get(d));
        }
    }

    drawDevice(kind, dark) {
        const ink = '#153b60', blue = '#075bb8', paper = '#fff', light = '#c3e3ff';
        const shape = (...args) => this.glyph(...args);
        if (kind === 'pc') {
            shape('M8 48V13Q8 9 12 9H52Q56 9 56 13V48Z', paper, ink);
            shape('M13 14H51V43H13Z',blue);
            shape('M21 23L27 29 21 35M32 35H42',null,paper,3);
            shape('M8 48H56L62 54Q62 57 57 57H7Q2 57 2 54Z',light,ink);
            shape('M26 51H38',null,ink,2);
        } else if (kind === 'router') {
            shape('M12 36V10M52 36V10',null,dark ? light : ink,4);
            shape('M5 40L12 29H52L59 40',light,ink);
            shape('M5 40H59V51Q59 55 55 55H9Q5 55 5 51Z',paper,ink);
            shape('M12 47H13M20 47H21M28 47H29',null,'#00876e',4);
            shape('M41 47H51',null,blue,4);
            shape('M20 14Q32 3 44 14M25 20Q32 14 39 20M32 25V25.5',null,dark ? '#84c5ff' : blue,3.4);
        } else if (kind === 'hub') {
            shape('M5 19V45C5 62 59 62 59 45V19Z', light, ink);
            shape('M5 33C5 49 59 49 59 33',null,ink);
            shape('M5 19C5 1 59 1 59 19S5 37 5 19Z',blue,ink);
            shape('M14 19H26L22 16M50 19H38L42 22M31 17V10L27 13M33 21V28L37 25',null,paper,2.4);
        } else if (kind === 'unknown') {
            this.ctx.setLineDash([4, 5]);
            shape('M32 6A26 26 0 1 0 32 58A26 26 0 1 0 32 6Z','#fff2dd','#ae4309');
            this.ctx.setLineDash([]);
            shape('M23 26C23 11 48 15 41 29C38 34 32 32 32 39M32 46V47',null,'#943605',4);
        } else {
            const color = kind === 'dns' ? '#5640ac' : '#00766a';
            shape('M9 14L16 6H48L55 14V56H9Z',kind === 'dns' ? '#ddd7ff' : '#9fe3cf',ink);
            shape('M9 14H55V28H9ZM9 42H55V56H9Z',paper,ink);
            shape('M9 28H55V42H9Z',color,ink);
            shape('M16 21H27M16 49H27M41 21H42M47 21H48M41 49H42M47 49H48',null,color,3.5);
            shape('M16 35H27M41 35H42M47 35H48',null,paper,3.5);
        }
    }

    layout() {
        const pc = { kind: 'pc', label: 'PC', ip: '192.168.1.100' };
        let devices;
        if (this.currentRoute) {
            devices = this.currentRoute.map(({ ip, name }, i, hops) => {
                if (ip === null) return { kind: 'unknown', label: '応答なし' };
                if (i === hops.length - 1) {
                    // 中継機器のIPを直接指定した場合も機器の姿は変えない。
                    const kind = /^dns\./.test(name) ? 'dns' : /isp|gateway|ix-/.test(name) ? 'hub'
                        : /router/.test(name) ? 'router' : 'server';
                    return { kind, label: '目的地', ip };
                }
                if (/isp|gateway/.test(name)) return { kind: 'hub', label: 'ISP', ip };
                if (/ix/.test(name)) return { kind: 'hub', label: 'IX', ip };
                return { kind: 'router', label: 'ルーター', ip };
            });
        } else if (this.flow?.local) {
            devices = [];
        } else {
            devices = [{ kind: 'router', label: 'ルーター' }, { kind: 'hub', label: 'ISP' },
                this.flow?.dns ? { kind: 'dns', label: 'DNS', ip: this.dns } : { kind: 'server', label: '目的地' }];
        }
        const margin = Math.min(this.width < 500 ? 37 : 66, this.width / 6);
        const gap = (this.width - margin * 2) / (devices.length || 1);
        this.stagger = gap < 106;
        this.size = Math.min(76, gap * .6, this.height * .43);
        this.lane = Math.min(12, Math.max(5, this.size / 6));
        return [pc, ...devices].map((d, i) => ({
            ...d, hopNumber: i, x: devices.length ? margin + gap * i : this.width / 2,
            y: this.height / 2 - (this.stagger ? 0 : 21)
        }));
    }

    drawStaticNetwork() {
        this.ctx.clearRect(0, 0, this.width, this.height);
        // 回転の途中でも、飛行中のパケットが参照する座標を更新する。
        const nodes = this.layout().map((node, i) => {
            const ref = this.dynamicNodes?.[i] || {};
            return Object.assign(ref, {ip: undefined}, node);
        });
        this.dynamicNodes = nodes;
        if (!this.currentRoute) {
            const [pc, router1, isp, dns] = nodes;
            this.nodes = { pc, router1, isp, dns };
        }
        if (typeof Path2D === 'undefined') return;
        const label = nodes.map(n => [n.label, n.ip].filter(Boolean).join(' ')).join(' → ');
        if (this.canvas.getAttribute('aria-label') !== label) this.canvas.setAttribute('aria-label', label);
        this.ctx.lineJoin = this.ctx.lineCap = 'round';
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const send = dark ? '#84c5ff' : '#075bb8';
        const reply = dark ? '#70e5c5' : '#00766a';
        for (let i = 1; i < nodes.length; i++) {
            const left = nodes[i-1].x + this.size / 2;
            const right = nodes[i].x - this.size / 2;
            const y = nodes[i].y;
            if (this.flow?.idle || i > this.flow?.to || i <= this.flow?.from) {
                this.arrow(left, right, y, dark ? '#7090ae' : '#9ab3cf', false, true);
            } else {
                this.arrow(left, right, y - this.lane, send);
                if (this.flow?.reply !== false) this.arrow(right, left, y + this.lane, reply, true);
            }
        }
        for (const node of nodes) this.drawNode(node, dark);
    }

    arrow(start, end, y, color, dashed = false, idle = false) {
        const c = this.ctx;
        const head = Math.sign(end - start) * Math.min(8, this.size / 8);
        c.beginPath();
        c.lineWidth = this.size > 50 ? 2.6 : 2;
        c.strokeStyle = color;
        if (dashed) c.setLineDash([6, 5]);
        c.moveTo(start, y);
        c.lineTo(end, y);
        c.stroke();
        c.setLineDash([]);
        if (idle) return;
        c.beginPath();
        c.moveTo(end - head, y - head * .65);
        c.lineTo(end, y);
        c.lineTo(end - head, y + head * .65);
        c.stroke();
    }

    drawNode({ x, y, kind, label, ip, hopNumber }, dark) {
        const c = this.ctx;
        c.save();
        c.translate(x - this.size / 2, y - this.size / 2);
        c.scale(this.size / 64, this.size / 64);
        this.drawDevice(kind, dark);
        c.restore();
        const above = this.stagger && hopNumber % 2 === 1;
        const small = this.width < 500;
        const labelY = above ? y - this.size / 2 - 30 : y + this.size / 2 + 12;
        const max = (this.stagger ? 2 : 1) * (this.dynamicNodes[1]?.x - this.dynamicNodes[0].x || this.width) - 6;
        const draw = (name, top) => {
            const edge = Math.min(c.measureText(name).width, max) / 2 + 3;
            c.fillText(name, Math.max(edge, Math.min(this.width - edge, x)), top, max);
        };
        c.fillStyle = dark ? '#edf5ff' : '#142944';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = 'bold ' + (small ? 13 : 16) + 'px sans-serif';
        draw(this.currentRoute && hopNumber ? hopNumber + ' ' + label : label, labelY);
        if (ip) {
            c.font = (small ? 12 : 14) + 'px Arial, sans-serif';
            c.fillStyle = dark ? '#c5d8ec' : '#39546d';
            draw(ip, labelY + (small ? 17 : 20));
        }
    }

    requestFrame() {
        if (this.framePending) return;
        this.framePending = true;
        requestAnimationFrame(now => {
            this.framePending = false;
            this.animate(now);
        });
    }

    // アニメーションループ
    animate(now) {
        this.drawStaticNetwork();

        // すべてのパケットを描画
        this.packets = this.packets.filter(packet => {
            if (!packet.active) return false;

            // 画面の更新頻度が異なっても、同じ時間をかけて移動する。
            packet.started ??= now;
            const position = (now - packet.started) / packet.duration * (packet.route.length - 1);
            const index = Math.floor(position);
            const progress = position - index;
            const from = packet.route[index];
            const to = packet.route[index + 1];
            if (!to) {
                packet.onComplete();
                return false;
            }
            this.drawPacket(from.x + (to.x - from.x) * progress,
                from.y + (to.y - from.y) * progress, packet.color);

            return true;
        });

        if (this.packets.length) this.requestFrame();
    }

    drawPacket(x, y, color) {
        if (typeof Path2D === 'undefined') return;
        const c = this.ctx;
        c.save();
        c.translate(x, y + (color === '#00766a' ? this.lane : -this.lane));
        if (this.size < 50) c.scale(.76, .76);
        this.glyph('M-12 -8H12V8H-12Z', color, '#fff', 2);
        this.glyph('M-11 -7L0 1 11 -7', null, '#fff', 2);
        c.restore();
    }

    // nslookupのアニメーション
    async animateNslookup() {
        const generation = this.generation;
        this.flow = { ...this.flow, dns: true };
        this.setupRoute(null);
        const route = [this.nodes.pc, this.nodes.router1, this.nodes.isp, this.nodes.dns];
        await this.animatePacketAlongRoute(route, '#075bb8', 800);
        if (generation !== this.generation) return;
        await this.animatePacketAlongRoute([...route].reverse(), '#00766a', 800);
    }

    async animateTraceroute({ route: routeData, hops }, forwarding = false) {
        const generation = this.generation;
        for (let i = 0; i < routeData.length && generation === this.generation; i++) {
            this.replayBtn.textContent = `再生を止める（${i + 1}/${routeData.length}）`;
            this.onStep?.('path', i);
            if (forwarding) await this.forward(i, routeData);
            else await this.animateTracerouteHop(i, routeData, undefined, hops[i].time !== null);
        }
    }

    // route は同じパケットを隣の機器へ渡す。traceroute は毎回PCから調べる。
    async forward(index, route) {
        const nodes = this.setupRoute(route);
        await this.animatePacketAlongRoute(nodes.slice(index, index + 2), '#075bb8', 550);
    }

    // ルート設定（動的ノード生成と描画）
    setupRoute(routeData) {
        if (routeData && routeData.length > 0) {
            this.currentRoute = routeData;
            this.drawStaticNetwork();
            return this.dynamicNodes;
        } else {
            this.currentRoute = null;
            this.drawStaticNetwork();
            return null;
        }
    }

    // 指定したノード列に沿ってパケットを移動させ、完了時に resolve する
    animatePacketAlongRoute(routeNodes, color = '#075bb8', durationMs = 500) {
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !routeNodes || routeNodes.length < 2) return Promise.resolve();

        const generation = this.generation;
        const returning = routeNodes[0].x > routeNodes.at(-1).x;
        this.onLeg?.(returning ? 'reply' : 'send');
        return new Promise(resolve => {
            const packet = {
                route: routeNodes, color, duration: durationMs, active: true,
                onComplete() {
                    packet.active = false;
                    if (generation === this.generation) this.onLeg?.(null);
                    clearTimeout(fallback);
                    resolve();
                }
            };
            // バックグラウンド等で描画が止まっても、復帰後に古い通信を再開しない。
            const fallback = setTimeout(packet.onComplete, durationMs + 150);
            this.packets.push(packet);
            this.requestFrame();
        });
    }

    // traceroute の特定ホップへの往復アニメーション
    async animateTracerouteHop(hopIndex, routeData, msPerSegment = NetworkVisualizer.MS_PER_SEGMENT, replied = true) {
        const nodes = this.setupRoute(routeData);
        if (!nodes || nodes.length < 2) return;

        const targetNodeIndex = Math.min(hopIndex + 1, nodes.length - 1);
        const forwardRoute = nodes.slice(0, targetNodeIndex + 1);

        // 区間ごとの速さを一定にする。区間数から所要時間を出すので、
        // 遠いホップほど時間がかかり、1区間を進む速さは変わらない。
        const segments = Math.max(1, forwardRoute.length - 1);
        const durationMs = Math.min(NetworkVisualizer.MAX_ANIM_MS, segments * msPerSegment);

        const generation = this.generation;
        await this.animatePacketAlongRoute(forwardRoute, '#075bb8', durationMs);
        if (generation !== this.generation) return;

        if (!replied) return;
        const returnRoute = [...forwardRoute].reverse();
        await this.animatePacketAlongRoute(returnRoute, '#00766a', Math.max(200, durationMs * 0.6));
    }

    // ping の往復アニメーション
    async animatePingStep(routeData, replied = true) {
        const nodes = this.setupRoute(routeData);
        if (!nodes || nodes.length < 2) return;

        // 往路・復路それぞれを区間数に応じた時間で進める
        const segments = Math.max(1, nodes.length - 1);
        const halfDuration = Math.min(NetworkVisualizer.MAX_ANIM_MS, segments * NetworkVisualizer.MS_PER_SEGMENT_PING);
        // 往路: PC -> サーバ
        const generation = this.generation;
        await this.animatePacketAlongRoute(nodes, '#075bb8', halfDuration);
        if (!replied || generation !== this.generation) return;
        // 復路: サーバ -> PC
        const returnRoute = [...nodes].reverse();
        await this.animatePacketAlongRoute(returnRoute, '#00766a', halfDuration);
    }

    // すべてのパケットをクリア
    clearPackets() {
        this.generation++;
        if (this.replaying) this.endReplay();
        for (const packet of this.packets) packet.onComplete?.();
        this.packets = [];
        this.drawStaticNetwork();
    }
}
