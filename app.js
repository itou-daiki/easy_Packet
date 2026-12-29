// メインアプリケーション
class EasyPacketApp {

    constructor() {
        this.simulator = new CommandSimulator();
        this.visualizer = new NetworkVisualizer('network-canvas');
        this.consoleOutput = document.getElementById('console-output');
        this.consoleInput = document.getElementById('console-input');
        this.readings = document.getElementById('reading') ? new PacketReadings(this.consoleOutput) : null;
        this.runBtn = document.getElementById('run-btn');
        this.abortBtn = document.getElementById('abort-btn');
        this.defaultPlaceholder = this.consoleInput ? this.consoleInput.placeholder : '';
        this.commandHistory = [];
        this.historyDraft = '';
        this.clearedLines = [];
        this.historyIndex = -1;
        this.isExecuting = false;
        this.isAborted = false;
        this.currentSleepTimer = null;
        this.currentSleepResolver = null;
        this.setupEventListeners();

        // ウェルカムメッセージ
        this.printWelcome();
    }

    setupEventListeners() {
        this.saveLog = document.getElementById('save-log');
        this.restoreLog = document.getElementById('restore-log');
        this.restoreLog?.addEventListener('click', () => {
            if (this.isExecuting || !this.clearedLines.length) return;
            // 消去後に別の宛先を調べていれば、その比較を優先する。
            const ip = this.consoleOutput.childElementCount ? this.readings?.selectedIp : this.clearedIp;
            this.consoleOutput.prepend(...this.clearedLines);
            this.clearedLines = [];
            this.updateRestore();
            this.saveLog.disabled = false;
            this.readings?.compare(ip);
            this.scrollToBottom();
            this.consoleOutput.focus();
        });
        this.saveLog?.addEventListener('click', () => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([
                'easyPacket　教材内の模擬データ（実測なし・表示中の直近500行まで）\n\n',
                this.readings.exportLog(), '\n\n応答がなかったとき、名前の解決と宛先への通信のどこまで確かめられましたか？'
            ], {type: 'text/plain;charset=utf-8'}));
            link.download = '通信実習.txt';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 3000);
        });
        this.runBtn?.addEventListener('click', () => this.executeCommand());
        // コマンド入力
        this.consoleInput.addEventListener('keydown', (e) => {
            if (e.isComposing || this.isExecuting) return;
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!this.isExecuting) {
                    this.executeCommand();
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                this.navigateHistory(-1);
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                this.navigateHistory(1);
            }
        });

        // 実行中断用キーハンドラ（documentに登録してフォーカス問わずEscで中断）
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isExecuting) {
                e.preventDefault();
                this.abortExecution();
            } else if (e.key === 'Escape' && this.visualizer.replaying) {
                e.preventDefault();
                this.visualizer.clearPackets();
            }
        });

        // 中止ボタン
        if (this.abortBtn) {
            this.abortBtn.addEventListener('click', () => {
                if (this.isExecuting) {
                    this.abortExecution();
                }
            });
        }

        // クイックコマンドボタン
        document.querySelectorAll('.cmd-btn, .follow-ups button').forEach(button => {
            button.addEventListener('click', () => {
                if (this.isExecuting) return;
                const cmd = button.dataset.cmd || button.dataset.next;
                if (window.matchMedia?.('(max-width: 760px)').matches) {
                    document.querySelector('.visualization-area').scrollIntoView({ block: 'start' });
                }
                this.executeCommand(cmd);
            });
        });

        // 回転や配色の変更を次の描画に反映する。連続した通知は1フレームにまとめる。
        let followLog = true;
        const output = this.consoleOutput;
        output.addEventListener?.('scroll', () => {
            followLog = output.scrollHeight - output.scrollTop - output.clientHeight < 2;
        });
        let pending = false;
        const resize = () => {
            if (pending) return;
            pending = true;
            requestAnimationFrame(() => {
                pending = false;
                this.visualizer.setupCanvas();
                this.visualizer.drawStaticNetwork();
                if (followLog) this.scrollToBottom();
            });
        };
        const wrapper = document.querySelector('.canvas-wrapper');
        if (typeof ResizeObserver !== 'undefined' && wrapper) {
            new ResizeObserver(resize).observe(wrapper);
        }
        window.addEventListener('resize', resize);
        window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', resize);
    }

    setControlsLocked(locked) {
        if (this.restoreLog) this.restoreLog.disabled = locked;
        if (this.runBtn) this.runBtn.disabled = locked;
        if (this.consoleInput) {
            this.consoleInput.readOnly = locked;
            if (locked) {
                this.consoleInput.setAttribute('aria-busy', 'true');
                this.consoleInput.placeholder = '実行中... (Escで中止)';
            } else {
                this.consoleInput.removeAttribute('aria-busy');
                this.consoleInput.placeholder = this.defaultPlaceholder;
            }
        }

        if (this.abortBtn) {
            this.abortBtn.style.display = locked ? 'inline-block' : 'none';
        }

        document.querySelectorAll('.cmd-btn, .follow-ups button').forEach(button => {
            button.disabled = locked;
        });
    }

    abortExecution() {
        if (!this.isExecuting || this.isAborted) return;
        this.isAborted = true;
        // 進行中のsleepを即時解除
        if (this.simulator && typeof this.simulator.abort === 'function') {
            this.simulator.abort();
        }
        if (this.currentSleepTimer) {
            clearTimeout(this.currentSleepTimer);
            this.currentSleepTimer = null;
        }
        if (this.currentSleepResolver) {
            this.currentSleepResolver();
            this.currentSleepResolver = null;
        }

        // パケットアニメーション停止
        this.visualizer.clearPackets();
    }

    printWelcome() {
        this.printLine({ type: 'info', text: 'コマンドを選ぶか、入力して実行してください。' });
        this.printLine({ type: 'success', text: '例　nslookup school.example' });
        this.scrollToBottom();
    }

    async executeCommand(preset) {
        const commandLine = (preset ?? this.consoleInput.value).trim();
        if (this.isExecuting) return;
        if (!commandLine) {
            this.printLine({ type: 'warning', text: 'コマンドを入力してください。例　nslookup school.example' });
            this.scrollToBottom();
            return;
        }

        this.visualizer.resetDisplay();

        if (this.saveLog) this.saveLog.disabled = true;
        this.isExecuting = true;
        this.isAborted = false;
        if (this.simulator && typeof this.simulator.resetAbort === 'function') {
            this.simulator.resetAbort();
        }
        this.setControlsLocked(true);

        if (!preset) this.consoleInput.value = '';
        this.commandHistory.push(commandLine);
        if (this.commandHistory.length > 100) this.commandHistory.shift();
        this.historyIndex = this.commandHistory.length;

        // コマンドの種類とドメインを取得
        const parts = commandLine.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const domain = (parts[1] || '').toLowerCase();
        const previousIp = this.readings?.selectedIp;

        this.readings?.show({
            nslookup: '名前解決　DNSにIPアドレスを問い合わせています。',
            ping: '応答時間　送信してから返事が届くまでの時間を調べます。',
            traceroute: '経路　PCに近い機器から順にたどります。'
        }[cmd]);
        let hasError = false;
        let errorMessage = '';
        let lookupFailed = false;
        let routeData = null;
        const replies = [];
        let pingRecord;
        let pingIp;
        const finishedSteps = [];
        let resolvedIp;

        try {
            // ストリーミング実行: 1行受け取るたびに即時描画・アニメーション同期
            for await (const result of this.simulator.execute(commandLine)) {
                if (this.isAborted) break;

                if (result.type === 'clear') {
                    this.clearConsole(previousIp);
                    continue;
                }

                if (result.type === 'error' || result.failed) {
                    hasError = true;
                    if (result.lookupFailed) lookupFailed = true;
                    if (!errorMessage && result.type === 'error') errorMessage = result.text;
                }

                const header = result.tracerouteHeader || result.pingHeader;
                if (header) {
                    pingIp = result.pingHeader?.ip;
                    routeData = header.routes;
                    this.visualizer.setupRoute(routeData);
                }
                if (result.hopData) {
                    const replied = cmd !== 'route' && result.hopData.time !== null;
                    replies.push(replied);
                    await this.visualizer.animateTracerouteHop(result.hopIndex, routeData, undefined, replied);
                }
                if (result.pingStep) {
                    await this.visualizer.animatePingStep(routeData, result.pingStep.time !== null);
                }
                if (result.resolvedIp) resolvedIp = result.resolvedIp;
                if (result.pingRecord) pingRecord = result.pingRecord;
                if (result.type === 'command' && cmd === 'nslookup') {
                    await this.visualizer.animateNslookup();
                }

                if (this.isAborted) break;
                // コンソールに行を出力（即座に描画）
                this.printLine(result);
                if (result.pingStep) finishedSteps.push(result.pingStep);
                this.scrollToBottom();

                // コマンド行以外は、スムーズな描画と中断検知のために極短い遅延を挟む
                if (result.type !== 'command' && !result.pingRecord) {
                    await this.sleep(20);
                }
            }

            if (!this.isAborted && hasError) {
                this.visualizer.executeAnimation({ type: cmd, failed: true });
                this.readings?.show(errorMessage, '', lookupFailed ? 'retry' : '');
            } else if (!this.isAborted) {
                if (replies.length) {
                    this.visualizer.enableReplay({ type: 'traceroute', route: routeData, replies });
                    const message = cmd === 'route'
                        ? '転送判断　各機器の経路表で、次に渡す相手を確認します。'
                        : replies.includes(false)
                            ? '経路　＊は時間内に応答がなかった箇所です。図は教材の想定経路です。'
                            : `経路　${domain} まで${replies.length}ホップ。各行の時間はPCとその機器との往復です。`;
                    this.readings?.show(message, domain, cmd);
                    this.readings?.compare(routeData.at(-1).ip);
                } else if (pingRecord) {
                    this.visualizer.enableReplay({ type: cmd, route: routeData, times: pingRecord.times });
                    const target = domain === pingRecord.ip ? 'IPアドレスを直接指定' : domain;
                    const { received, times } = pingRecord;
                    let message = `${target}　time は送信から応答までの往復時間です。`;
                    if (!received) {
                        message = `${target}　${domain === pingRecord.ip ? '指定したIPから返事が届きません。' : '名前解決は成功しました。'}`;
                    } else if (received < times.length) {
                        message = `${target}　${times.length}回中${received}回が応答。平均は${received}回分。`;
                    }
                    this.readings?.show(message, domain, cmd);
                    this.readings?.compare(pingRecord.ip);
                } else if (resolvedIp) {
                    this.visualizer.enableReplay({ type: cmd });
                    this.readings?.show(`名前解決　${domain} → ${resolvedIp}。DNSからの回答です。相手の応答は ping で確かめます。`, domain, cmd);
                    this.readings?.compare(resolvedIp);
                }
            }
        } catch (error) {
            this.readings?.show('実行を完了できませんでした。もう一度試してください。');
            console.error('コマンド実行中にエラーが発生しました:', error);
            this.printLine({ type: 'error', text: `予期せぬエラーが発生しました: ${error.message || error}` });
        } finally {
            this.isExecuting = false;
            this.setControlsLocked(false);
            if (this.isAborted) {
                const count = finishedSteps.length;
                const received = finishedSteps.filter(step => step.time !== null).length;
                const message = pingIp
                    ? `${domain} を中止。全4回のうち結果が出たのは${count}回（応答${received}回、時間切れ${count - received}回）。中止分は集計しません。`
                    : 'コマンドの実行を中止しました。';
                this.printLine({ type: 'warning', text: message });
                this.readings?.show(message);
                if (pingIp) this.readings?.compare(pingIp);
            }
            if (this.saveLog) this.saveLog.disabled = !this.consoleOutput.childElementCount;
            this.scrollToBottom();
            if (this.consoleInput && (!preset || !window.matchMedia?.('(pointer: coarse)').matches)) {
                this.consoleInput.focus({ preventScroll: true });
            }
        }
    }

    printLine(result) {
        const line = document.createElement('div');
        line.className = `console-line ${result.type}`;
        line.textContent = result.text;
        if (result.addressRole) {
            const role = document.createElement('span');
            role.className = 'address-role';
            role.textContent = result.addressRole;
            line.append('  ', role);
        }

        if (result.pingRecord) line.pingRecord = result.pingRecord;
        if (result.pingStep?.time) {
            line.title = 'TTLは、パケットが通過できる残りのホップ数を表します。';
        }

        this.consoleOutput.appendChild(line);

        // コンソール出力行数の上限チェック（500行上限）
        while (this.consoleOutput.children.length > 500) {
            this.consoleOutput.removeChild(this.consoleOutput.firstChild);
        }
        if (this.clearedLines.length + this.consoleOutput.children.length > 500) {
            this.clearedLines.shift();
            this.updateRestore();
        }
    }

    scrollToBottom() {
        this.consoleOutput.scrollTop = this.consoleOutput.scrollHeight;
    }

    clearConsole(previousIp) {
        if (this.consoleOutput.childElementCount) {
            this.clearedLines = Array.from(this.consoleOutput.children);
            this.clearedIp = previousIp;
            this.updateRestore();
        }
        this.consoleOutput.textContent = '';
        this.visualizer.clearPackets();
    }

    updateRestore() {
        const count = this.clearedLines.length;
        this.restoreLog.hidden = !count;
        this.restoreLog.textContent = `消した記録を戻す（${count}行）`;
    }

    navigateHistory(direction) {
        if (this.commandHistory.length === 0) return;

        if (this.historyIndex === this.commandHistory.length) this.historyDraft = this.consoleInput.value;
        this.historyIndex += direction;

        if (this.historyIndex < 0) {
            this.historyIndex = 0;
        } else if (this.historyIndex >= this.commandHistory.length) {
            this.historyIndex = this.commandHistory.length;
            this.consoleInput.value = this.historyDraft;
            return;
        }

        this.consoleInput.value = this.commandHistory[this.historyIndex];
    }

    sleep(ms) {
        if (this.isAborted) return Promise.resolve();
        return new Promise(resolve => {
            this.currentSleepResolver = resolve;
            this.currentSleepTimer = setTimeout(() => {
                this.currentSleepTimer = null;
                this.currentSleepResolver = null;
                resolve();
            }, ms);
        });
    }
}

// アプリケーション初期化
window.addEventListener('DOMContentLoaded', () => {
    window.app = new EasyPacketApp();
});
