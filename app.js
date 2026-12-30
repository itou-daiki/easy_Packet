// メインアプリケーション
class EasyPacketApp {

    constructor() {
        this.simulator = new CommandSimulator();
        this.visualizer = new NetworkVisualizer('network-canvas');
        this.consoleOutput = document.getElementById('console-output');
        this.consoleInput = document.getElementById('console-input');
        this.readings = document.getElementById('reading') ? new PacketReadings(this.consoleOutput, this.visualizer) : null;
        this.visualizer.onStep = (kind, index) => this.readings?.markStep(kind, index);
        this.runBtn = document.getElementById('run-btn');
        this.abortBtn = document.getElementById('abort-btn');
        this.defaultPlaceholder = this.consoleInput ? this.consoleInput.placeholder : '';
        this.commandHistory = [];
        this.serial = 0;
        this.historyDraft = '';
        this.clearedLines = [];
        this.historyIndex = -1;
        this.isExecuting = false;
        this.isAborted = false;
        this.currentSleepTimer = null;
        this.currentSleepResolver = null;
        this.setupEventListeners();

        // ウェルカムメッセージ
        if (!this.readings?.restore(this)) this.printWelcome();
    }

    setupEventListeners() {
        this.saveLog = document.getElementById('save-log');
        this.restoreLog = document.getElementById('restore-log');
        this.readings?.review.addEventListener('change', () => {
            this.readings.present(Number(this.readings.review.value), this.visualizer, true);
        });
        this.restoreLog?.addEventListener('click', () => {
            if (this.isExecuting || !this.clearedLines.length) return;
            const { id, step } = this.consoleOutput.childElementCount ? this.readings.view() : this.clearedView;
            this.consoleOutput.prepend(...this.clearedLines);
            this.clearedLines = [];
            this.updateRestore();
            this.saveLog.disabled = false;
            this.readings.present(id, this.visualizer, true);
            if (step != null && this.readings.current?.id === id) this.readings.inspect(id, step, false);
            if (this.readings.current) {
                this.readings.review.focus({ preventScroll: true });
                document.querySelector('.visualization-area').scrollIntoView({ block: 'start' });
            } else this.consoleOutput.focus({ preventScroll: true });
        });
        this.saveLog?.addEventListener('click', () => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([
                'easyPacket　教材内の模擬データ（実測なし・表示中の直近500行まで）\n\n',
                this.readings.exportLog(), '\n\n応答がなかったとき、名前の解決と宛先への通信のどこまで確かめられましたか？'
            ], {type: 'text/plain;charset=utf-8'}));
            link.download = '通信実習.txt';
            link.click();
            this.readings.remember(this.simulator.parkRun);
            setTimeout(() => URL.revokeObjectURL(link.href), 3000);
        });
        this.runBtn?.addEventListener('click', () => this.executeCommand());
        // 過去の失敗を選んで直す場合も、書きかけの入力を履歴や保存文に混ぜない。
        this.restoreDraft = document.getElementById('restore-draft');
        this.readings?.edit.addEventListener('click', () => {
            const trial = this.readings.current;
            if (this.isExecuting || !trial?.error) return;
            const input = this.consoleInput;
            if (input.value && input.value !== trial.command && this.restoreDraft.hidden) {
                this.draft = input.value;
                this.restoreDraft.hidden = false;
            }
            this.historyIndex = this.commandHistory.length;
            input.value = trial.command;
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
            input.scrollIntoView({ block: 'center' });
        });
        this.restoreDraft?.addEventListener('click', () => {
            this.restoreInput();
            this.consoleInput.focus();
        });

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
        document.querySelectorAll('.cmd-btn, .follow-ups button:not(#edit-command)').forEach(button => {
            button.addEventListener('click', () => {
                if (this.isExecuting) return;
                const cmd = button.dataset.cmd || button.dataset.next;
                this.executeCommand(cmd, button === this.readings?.ping ? this.readings.compareId : undefined);
            });
        });

        // 回転に伴うサイズ変更は1フレームにまとめる。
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
        // 配色だけが変わる場合は、選択中の経路と再生位置を保って描き直す。
        window.addEventListener('dit-theme-change', () => this.visualizer.requestFrame());
    }

    setControlsLocked(locked) {
        if (this.restoreLog) this.restoreLog.disabled = locked;
        if (this.restoreDraft) this.restoreDraft.disabled = locked;
        if (this.readings) this.readings.review.disabled = locked;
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

    restoreInput() {
        this.consoleInput.value = this.draft ?? '';
        this.draft = undefined;
        if (this.restoreDraft) this.restoreDraft.hidden = true;
        this.historyIndex = this.commandHistory.length;
    }

    async executeCommand(preset, compareId) {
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

        if (!preset) this.restoreInput();
        this.commandHistory.push(commandLine);
        if (this.commandHistory.length > 100) this.commandHistory.shift();
        this.historyIndex = this.commandHistory.length;

        // コマンドの種類とドメインを取得
        const parts = commandLine.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const domain = (parts[1] || '').toLowerCase();
        const previousView = this.readings?.view();
        const type = cmd === 'tracert' ? 'traceroute' : cmd;
        const trial = {
            id: ++this.serial, time: new Date().toTimeString().slice(0, 8),
            command: commandLine, type, domain, hops: []
        };
        this.readings?.begin(trial);
        const showResult = this.readings && (['nslookup', 'traceroute', 'route', 'ping'].includes(type)
            || preset === 'ipconfig');
        if (showResult) {
            const work = document.querySelector('.visualization-area');
            // 画面が切り替わっても、キーボードだけで中止・履歴へ進めるようにする。
            this.abortBtn.focus({ preventScroll: true });
            if (window.matchMedia('(max-width: 760px)').matches || work.getBoundingClientRect().top < 0) {
                work.scrollIntoView({ block: 'start' });
            }
        }
        let cleared = false;
        const finishedSteps = [];
        // 入力検査で終わる操作にも開始行を付け、消去したログには追加しない。
        let started = false;
        const start = () => {
            this.printLine({ type: 'command', text: `$ ${trial.command}　#${trial.id} ${trial.time}` });
            started = true;
            this.scrollToBottom();
        };

        try {
            // ストリーミング実行: 1行受け取るたびに即時描画・アニメーション同期
            for await (const result of this.simulator.execute(commandLine)) {
                if (this.isAborted) break;

                if (result.type === 'clear') {
                    this.clearConsole(previousView);
                    cleared = true;
                    continue;
                }

                if (!started) {
                    trial.inputError = result.type === 'error';
                    start();
                }
                if (result.type === 'error' && !trial.error) {
                    trial.error = result.text;
                    trial.correction = result.correction;
                    // テキスト単体でも、応答なしと入力段階の失敗を区別する。
                    if (trial.inputError) result.text = '未送信　' + result.text;
                }
                if (result.type === 'command') {
                    if (type === 'nslookup') await this.visualizer.animateNslookup();
                    continue;
                }
                if (result.dns) trial.dns = result.dns;
                const header = result.tracerouteHeader || result.pingHeader;
                if (header) {
                    trial.ip = header.ip;
                    trial.route = header.routes;
                    this.readings?.flow(trial);
                    this.visualizer.setupRoute(trial.route);
                }
                if (result.hopData) {
                    this.readings?.flow(trial, result.hopIndex, result.hopData);
                    if (type === 'route') await this.visualizer.forward(result.hopIndex, trial.route);
                    else await this.visualizer.animateTracerouteHop(result.hopIndex, trial.route, undefined, result.hopData.time !== null);
                }
                if (result.pingStep) {
                    this.readings?.flow(trial, result.pingStep.seq, result.pingStep);
                    await this.visualizer.animatePingStep(trial.route, result.pingStep.time !== null);
                }
                if (result.resolvedIp) trial.ip = result.resolvedIp;

                if (this.isAborted) break;
                // コンソールに行を出力（即座に描画）
                this.printLine(result);
                if (result.pingStep) finishedSteps.push(result.pingStep);
                if (result.hopData) trial.hops.push(result.hopData);
                if (result.pingRecord) {
                    trial.ping = { ...result.pingRecord, id: trial.id, time: trial.time, compareId };
                }
                this.scrollToBottom();

                // コマンド行以外は、スムーズな描画と中断検知のために極短い遅延を挟む
                if (result.type !== 'command' && !result.pingRecord) {
                    await this.sleep(20);
                }
            }

            if (!this.isAborted && trial.error) this.visualizer.executeAnimation({ type, failed: true });
        } catch (error) {
            if (!started) start();
            trial.error = '実行を完了できませんでした。もう一度試してください。';
            console.error('コマンド実行中にエラーが発生しました:', error);
            this.printLine({ type: 'error', text: `予期せぬエラーが発生しました: ${error.message || error}` });
        } finally {
            this.isExecuting = false;
            this.setControlsLocked(false);
            if (this.isAborted) {
                if (!started) start();
                const count = finishedSteps.length;
                const received = finishedSteps.filter(step => step.time !== null).length;
                const message = type === 'ping' && trial.ip
                    ? `${domain} を中止。全4回のうち結果が出たのは${count}回（応答${received}回、時間切れ${count - received}回）。中止分は集計しません。`
                    : 'コマンドの実行を中止しました。';
                this.printLine({ type: 'warning', text: message });
                trial.stopped = message;
                delete trial.ping;
            }
            if (!cleared && this.readings) {
                // 試行と最後の出力行を一緒に保持し、消去・復元・行数制限でずれないようにする。
                this.consoleOutput.lastElementChild.trial = trial;
                this.readings.present(trial.id, this.visualizer);
            }
            if (this.saveLog) this.saveLog.disabled = !this.consoleOutput.childElementCount;
            this.scrollToBottom();
            if (showResult && (preset || window.matchMedia('(max-width: 760px)').matches)) {
                this.readings.review.focus({ preventScroll: true });
            } else if (this.consoleInput && (!preset || !window.matchMedia?.('(pointer: coarse)').matches)) {
                this.consoleInput.focus({ preventScroll: true });
            }
        }
    }

    printLine(result) {
        const line = document.createElement('div');
        line.className = `console-line ${result.type}`;
        const { type, text, addressRole, columns, selected } = result;
        line.entry = { type, text, addressRole, columns, selected };
        line.textContent = text;
        if (columns) {
            line.classList.add('columns');
            if (selected) line.classList.add('chosen');
            line.replaceChildren(...columns.map(value => {
                const span = document.createElement('span');
                span.textContent = value;
                return span;
            }));
        }
        if (result.addressRole) {
            const role = document.createElement('span');
            role.className = 'address-role';
            role.textContent = result.addressRole;
            line.append('  ', role);
        }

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

    clearConsole(previousView) {
        if (this.consoleOutput.childElementCount) {
            this.clearedLines = Array.from(this.consoleOutput.children);
            this.clearedView = previousView;
            this.updateRestore();
        }
        this.consoleOutput.textContent = '';
        this.readings?.present(null, this.visualizer);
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
