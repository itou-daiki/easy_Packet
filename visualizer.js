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
        this.replayBtn.textContent = '再生を止める';
        try {
            await this.executeAnimation(this.lastCommand);
        } finally {
            if (generation === this.generation) this.endReplay();
        }
    }

    endReplay() {
        this.replaying = false;
        this.replayBtn.textContent = '図を再生';
        this.onStep?.();
    }

    resetDisplay() {
        this.clearPackets();
        this.dns = null;
        this.destination = null;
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

    // 動的にノードを生成（tracerouteの経路に基づく）- ジグザグ配置で見やすく
    generateNodes(routeData) {
        const nodes = [];
        const centerY = this.height / 2;
        // キャンバス高さに応じて上下ラベルがはみ出さない振れ幅を算出
        const verticalOffset = Math.min(52, Math.max(22, (this.height - 120) / 2));

        // 描画範囲を考慮した配置計算
        const leftMargin = Math.min(52, Math.max(36, this.width * 0.08));
        const rightMargin = leftMargin;
        const totalNodes = routeData.length + 1; // PC + 経由地

        // canvas幅内に必ず収まるように間隔を計算
        const availableWidth = Math.max(100, this.width - leftMargin - rightMargin);
        const spacing = totalNodes > 1 ? availableWidth / (totalNodes - 1) : availableWidth;

        // 開始ノード（PC）
        nodes.push({
            x: leftMargin,
            y: centerY,
            label: 'PC',
            fullLabel: 'あなたのPC',
            color: '#0071BC',
            name: 'pc',
            hopNumber: 0
        });

        // 経由地のノードをジグザグ配置
        routeData.forEach((hop, index) => {
            const hopNumber = index + 1;
            const isEven = hopNumber % 2 === 0;

            let color = '#0f766e';
            let shortLabel = 'ルーター';
            if (hop.ip === null) {
                color = '#586576';
                shortLabel = '応答なし';
            } else if (index === routeData.length - 1) {
                color = '#15803d';
                shortLabel = '目的地';
            } else if (hop.name.includes('isp') || hop.name.includes('gateway')) {
                color = '#b45309';
                shortLabel = 'ISP';
            } else if (hop.name.includes('ix')) {
                shortLabel = 'IX';
            }

            nodes.push({
                x: leftMargin + spacing * hopNumber,
                y: isEven ? centerY + verticalOffset : centerY - verticalOffset,
                label: shortLabel,
                fullLabel: hop.ip ?? '＊ ＊ ＊',
                color: color,
                name: hop.name,
                ip: hop.ip,
                hopNumber: hopNumber,
                time: hop.time
            });
        });

        return nodes;
    }

    // 静的なネットワーク図を描画
    drawStaticNetwork() {
        this.ctx.clearRect(0, 0, this.width, this.height);

        if (this.currentRoute && this.currentRoute.length > 0) {
            // tracerouteの経路を表示
            const nodes = this.generateNodes(this.currentRoute);
            
            // 接続線を描画
            for (let i = 0; i < nodes.length - 1; i++) {
                this.drawConnection(nodes[i], nodes[i + 1]);
            }

            // ノードを描画
            nodes.forEach(node => this.drawNode(node));
            
            // 飛行中の往路・復路も同じノードを参照する。回転後の座標を反映する。
            this.dynamicNodes = nodes.map((node, i) => Object.assign(this.dynamicNodes?.[i] || {}, node));
        } else {
            // デフォルトの構成図（canvas幅・高さに収まるよう相対座標で配置）
            const isNarrow = this.width < 480;
            const padX = isNarrow ? 34 : Math.min(55, Math.max(40, this.width * 0.09));
            const usableW = Math.max(120, this.width - padX * 2);
            const colX = (index) => padX + (usableW * index) / 3;
            const centerY = this.height / 2;
            const branchY = Math.min(55, Math.max(28, (this.height - 96) / 2));

            const layout = {
                pc: { x: colX(0), y: centerY, label: isNarrow ? 'PC' : 'あなたのPC', color: '#0071BC' },
                router1: { x: colX(1), y: centerY, label: 'ルーター', color: '#0f766e' },
                isp: { x: colX(2), y: centerY, label: 'ISP', color: '#b45309' },
                dns: { x: colX(3), y: centerY + branchY, label: 'DNS', fullLabel: this.dns, color: '#4338ca' },
                server: { x: colX(3), y: centerY - branchY, label: '目的地', fullLabel: this.destination, color: '#15803d' }
            };

            this.nodes ??= {};
            for (const [key, node] of Object.entries(layout)) {
                this.nodes[key] = Object.assign(this.nodes[key] || {}, node);
            }

            // 接続線を描画
            this.drawConnection(this.nodes.pc, this.nodes.router1);
            this.drawConnection(this.nodes.router1, this.nodes.isp);
            this.drawConnection(this.nodes.isp, this.nodes.server);
            this.drawConnection(this.nodes.isp, this.nodes.dns);

            // ノードを描画
            for (const key in this.nodes) {
                this.drawNode(this.nodes[key]);
            }
        }
    }

    drawConnection(node1, node2) {
        this.ctx.beginPath();
        this.ctx.strokeStyle = '#64748b';
        this.ctx.lineWidth = 2;
        this.ctx.moveTo(node1.x, node1.y);
        this.ctx.lineTo(node2.x, node2.y);
        this.ctx.stroke();
    }

    drawNode(node) {
        const isNarrow = this.width < 480;
        const radius = isNarrow ? 15 : 20;

        // ノードの円
        this.ctx.beginPath();
        this.ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
        this.ctx.fillStyle = node.color;
        this.ctx.fill();
        this.ctx.strokeStyle = '#fff';
        this.ctx.lineWidth = isNarrow ? 2 : 3;
        this.ctx.stroke();

        // ホップ番号を円の中に表示（PCを除く）
        if (node.hopNumber > 0) {
            this.ctx.fillStyle = '#fff';
            this.ctx.font = isNarrow ? 'bold 12px sans-serif' : 'bold 15px sans-serif';
            this.ctx.textAlign = 'center';
            this.ctx.textBaseline = 'middle';
            this.ctx.fillText(node.hopNumber, node.x, node.y);
        }

        // ラベル（円と重ならずキャンバス内に収まる位置に調整）
        const isLower = node.y > this.height / 2;
        const hasDetail = Boolean(node.fullLabel && node.fullLabel !== node.label);
        const labelOffset = isNarrow ? 24 : 30;
        const labelY = isLower ? node.y + labelOffset + 2 : (hasDetail ? node.y - (labelOffset + 12) : node.y - labelOffset);
        const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
        this.ctx.fillStyle = dark ? '#edf5ff' : '#17202c';
        this.ctx.font = isNarrow ? 'bold 11px sans-serif' : 'bold 14px sans-serif';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText(node.label, node.x, labelY);

        // 詳細情報（ホスト名）を小さく表示
        if (hasDetail) {
            const detailY = isLower ? labelY + 14 : node.y - (labelOffset - 3);
            this.ctx.font = isNarrow ? '10px sans-serif' : '12px sans-serif';
            this.ctx.fillStyle = dark ? '#bbcee5' : '#334155';

            // 長すぎる場合は省略
            let displayName = node.fullLabel;
            if (displayName.length > 18) {
                displayName = displayName.substring(0, 15) + '...';
            }
            const edge = Math.min(this.ctx.measureText(displayName).width / 2 + 2, this.width / 2);
            this.ctx.fillText(displayName, Math.min(this.width - edge, Math.max(edge, node.x)), detailY);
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
        // パケットの描画
        this.ctx.beginPath();
        this.ctx.arc(x, y, 8, 0, Math.PI * 2);
        this.ctx.fillStyle = color;
        this.ctx.fill();
        this.ctx.strokeStyle = '#fff';
        this.ctx.lineWidth = 2;
        this.ctx.stroke();

        // パケットの光る効果
        const gradient = this.ctx.createRadialGradient(x, y, 0, x, y, 15);
        gradient.addColorStop(0, color + 'aa');
        gradient.addColorStop(1, color + '00');
        this.ctx.fillStyle = gradient;
        this.ctx.beginPath();
        this.ctx.arc(x, y, 15, 0, Math.PI * 2);
        this.ctx.fill();
    }

    // nslookupのアニメーション
    async animateNslookup() {
        const generation = this.generation;
        this.setupRoute(null);
        const route = [this.nodes.pc, this.nodes.router1, this.nodes.isp, this.nodes.dns];
        await this.animatePacketAlongRoute(route, '#9f7aea', 800);
        if (generation !== this.generation) return;
        await this.animatePacketAlongRoute([...route].reverse(), '#68d391', 800);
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
        await this.animatePacketAlongRoute(nodes.slice(index, index + 2), '#ffd666', 550);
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
    animatePacketAlongRoute(routeNodes, color = '#ffd666', durationMs = 500) {
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !routeNodes || routeNodes.length < 2) return Promise.resolve();

        return new Promise(resolve => {
            const packet = {
                route: routeNodes, color, duration: durationMs, active: true,
                onComplete() {
                    packet.active = false;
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
        await this.animatePacketAlongRoute(forwardRoute, '#ffd666', durationMs);
        if (generation !== this.generation) return;

        if (!replied) return;
        const returnRoute = [...forwardRoute].reverse();
        await this.animatePacketAlongRoute(returnRoute, '#68d391', Math.max(200, durationMs * 0.6));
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
        await this.animatePacketAlongRoute(nodes, '#e48118', halfDuration);
        if (!replied || generation !== this.generation) return;
        // 復路: サーバ -> PC
        const returnRoute = [...nodes].reverse();
        await this.animatePacketAlongRoute(returnRoute, '#68d391', halfDuration);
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
