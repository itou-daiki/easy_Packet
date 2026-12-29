// メインアプリケーション
class EasyPacketApp {

    constructor() {
        this.simulator = new CommandSimulator();
        this.visualizer = new NetworkVisualizer('network-canvas');
        this.consoleOutput = document.getElementById('console-output');
        this.consoleInput = document.getElementById('console-input');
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
            this.consoleOutput.prepend(...this.clearedLines);
            this.clearedLines = [];
            this.updateRestore();
            this.saveLog.disabled = false;
            this.scrollToBottom();
            this.consoleOutput.focus();
        });
        this.saveLog?.addEventListener('click', () => {
            const body = Array.from(this.consoleOutput.children, line => line.textContent).join('\n');
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([
                'easyPacket　教材内で再現した通信（画面に残っている直近500行まで）\n\n',
                body, '\n\n応答がなかったとき、名前の解決と宛先への通信のどこまで確かめられましたか？'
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
        document.querySelectorAll('.cmd-btn').forEach(button => {
            button.addEventListener('click', () => {
                if (this.isExecuting) return;
                const cmd = button.getAttribute('data-cmd');
                if (window.matchMedia?.('(max-width: 760px)').matches) {
                    document.querySelector('.visualization-area').scrollIntoView({ block: 'start' });
                }
                this.executeCommand(cmd);
            });
        });

        // ウィンドウ・コンテナリサイズ対応 (ResizeObserver + デバウンス 100ms)
        let resizeTimeout = null;
        const debouncedResize = () => {
            if (resizeTimeout) clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(() => {
                this.visualizer.setupCanvas();
                this.visualizer.drawStaticNetwork();
            }, 100);
        };

        const canvasWrapper = document.querySelector('.canvas-wrapper') || document.querySelector('.network-diagram');
        if (typeof ResizeObserver !== 'undefined' && canvasWrapper) {
            const observer = new ResizeObserver(() => {
                debouncedResize();
            });
            observer.observe(canvasWrapper);
        }
        window.addEventListener('resize', debouncedResize);
        window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', debouncedResize);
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

        document.querySelectorAll('.cmd-btn').forEach(button => {
            button.disabled = locked;
        });
    }

    abortExecution() {
        if (!this.isExecuting || this.isAborted) return;
        this.isAborted = true;
        this.printLine({ type: 'warning', text: 'コマンドの実行を中止しました。' });
        this.scrollToBottom();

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

        let hasError = false;
        let routeData = null;
        let hopDataList = [];

        try {
            // 登録されている教材の経路を利用する
            if (Array.isArray(this.simulator.routesData?.[domain])) {
                routeData = this.simulator.routesData[domain];
            }

            // ストリーミング実行: 1行受け取るたびに即時描画・アニメーション同期
            for await (const result of this.simulator.execute(commandLine)) {
                if (this.isAborted) break;

                if (result.type === 'clear') {
                    this.clearConsole();
                    continue;
                }

                if (result.type === 'error' || result.failed) {
                    hasError = true;
                }

                // 1. traceroute のヘッダーを受け取った時点でルート表示を更新
                if (result.tracerouteHeader) {
                    if (result.tracerouteHeader.routes) {
                        routeData = result.tracerouteHeader.routes;
                    }
                    if (this.visualizer && typeof this.visualizer.setupRoute === 'function') {
                        this.visualizer.setupRoute(routeData);
                    }
                }

                // 2. traceroute のホップ行 (hopData) のアニメーション同期
                if (result.hopData) {
                    hopDataList.push(result.hopData);
                    if (!this.isAborted && !hasError && this.visualizer && typeof this.visualizer.animateTracerouteHop === 'function') {
                        // パケットが hop N に到達するアニメーション
                        // 到達直後にホップ行をコンソールに出力することで、パケット到達と行出力の時刻差を実質 0ms に同期
                        // 1区間あたり約200msで進むようにし、遠いホップほど時間がかかる形にする。
                        // 授業で目で追える速さを優先（上限1100ms）。
                        await this.visualizer.animateTracerouteHop(result.hopIndex, routeData || hopDataList);
                    }
                }

                // 3. ping のステップ行 (pingStep) のアニメーション同期
                if (result.pingStep) {
                    if (!this.isAborted && !hasError && this.visualizer && typeof this.visualizer.animatePingStep === 'function') {
                        await this.visualizer.animatePingStep(routeData);
                    }
                }

                // 4. nslookup / ipconfig の開始時アニメーション
                if (result.type === 'command') {
                    if (cmd === 'nslookup' && !hasError) {
                        this.visualizer.animateNslookup();
                    } else if ((cmd === 'ipconfig' || cmd === 'ifconfig' || cmd === 'whoami') && !hasError) {
                        this.visualizer.animateIpconfig();
                    }
                }

                if (this.isAborted) break;
                // コンソールに行を出力（即座に描画）
                this.printLine(result);
                this.scrollToBottom();

                // コマンド行以外は、スムーズな描画と中断検知のために極短い遅延を挟む
                if (result.type !== 'command') {
                    await this.sleep(20);
                }
            }

            if (!this.isAborted && hasError) {
                this.visualizer.executeAnimation({ type: cmd, failed: true });
            } else if (!this.isAborted) {
                if (['traceroute', 'tracert', 'route'].includes(cmd) && hopDataList.length) {
                    this.visualizer.enableReplay({ type: 'traceroute', route: routeData || hopDataList });
                } else if (cmd === 'ping' || cmd === 'nslookup') {
                    this.visualizer.enableReplay({ type: cmd, route: routeData });
                }
            }
        } catch (error) {
            console.error('コマンド実行中にエラーが発生しました:', error);
            this.printLine({ type: 'error', text: `予期せぬエラーが発生しました: ${error.message || error}` });
        } finally {
            this.isExecuting = false;
            if (this.saveLog) this.saveLog.disabled = !this.consoleOutput.childElementCount;
            this.setControlsLocked(false);
            this.scrollToBottom();
            if (this.consoleInput) {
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

        if (result.pingStep) {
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

    clearConsole() {
        if (this.consoleOutput.childElementCount) {
            this.clearedLines = Array.from(this.consoleOutput.children);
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
