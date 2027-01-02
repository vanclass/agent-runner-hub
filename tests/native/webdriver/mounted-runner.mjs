// Inspect the exact mounted Runner. This is a probe-only renderer dependency.
export function mountedRunner(browser, operation, argument) {
  return browser.execute((operation, argument) => {
    if (operation === 'retained-work') {
      const session = window.__wg3Observation.workSession;
      if (session?.view.id !== argument.tab || session.control.sessionId !== argument.session
        || session.control.snapshot.features?.generation !== argument.generation) return null;
      return session.control.work.attempts.find(attempt => attempt.submissionId === argument.requestId)?.work ?? null;
    }
    const host = document.querySelector('.terminal-host');
    const tab = document.querySelector('.runner-row.active')?.dataset.runnerId;
    let fiber = host?.[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
    for (; fiber; fiber = fiber.return) {
      const session = fiber.memoizedProps?.session;
      const terminal = session?.terminal;
      if (!tab || session?.view?.id !== tab || terminal?.element?.parentElement !== host) continue;
      const identity = { tab, session: session.control.sessionId };
      // Keep the idle installation's snapshots separate from the controlled Work timeline.
      function notificationFeed(control) {
        const probe = window.notificationProbe;
        if (probe.feed) return probe.feed;
        const receive = control.receive, watch = window.__wg3Observation, restore = watch.restore;
        let latest = control.snapshot;
        const apply = update => receive.call(control, update);
        control.receive = update => {
          const next = update.kind === 'snapshot' && update.snapshot;
          if (next?.state === 'ready' && next.runnerSessionId === latest.runnerSessionId
            && next.features?.generation === argument.generation && next.activity === 'idle') latest = next;
          else apply(update);
        };
        watch.restore = () => {
          control.receive = receive;
          delete probe.feed;
          restore();
          apply({ kind: 'snapshot', snapshot: latest });
        };
        return probe.feed = apply;
      }
      switch (operation) {
        case 'identity': return identity;
        // Reaches Runner as typed terminal input, encoded and written by the session's own input owner.
        case 'input': session.input.sendTerminal(session.input.encodeKeys(argument)); return true;
        case 'track-issue-grant': {
          const store = session.presentation.pages.activity;
          const watch = window.__wg3Observation;
          watch.lost = 0;
          watch.unsubscribe = store.subscribe(() => {
            if (!store.getSnapshot()?.presenting) watch.lost++;
          });
          return true;
        }
        case 'stop-issue-grant': {
          const watch = window.__wg3Observation;
          watch.unsubscribe?.();
          return watch.lost;
        }
        case 'execution-status': {
          const { binding, steps } = argument;
          if (identity.tab !== binding.tab || identity.session !== binding.session ||
              session.control.snapshot.features?.generation !== binding.generation) throw Error('Changed Runner');
          const store = session.presentation.pages.activity;
          // Idle sessions can retain terminal rows. Restore the latest real publication.
          let latest = store.getSnapshot();
          const publish = store.publish;
          store.publish = value => { latest = value; };
          const frames = [];
          return (async () => {
            try {
              for (const [status, settlement] of steps) {
                const record = { activity_id: 'probe', parent_id: null, parentage: 'root', kind: 'specialist',
                  name: 'research', associations: {}, detail: '', order: 1, status, settlement,
                  elapsed: { active_seconds: 12, running: status === 'running' }, received: performance.now() };
                publish.call(store, { version: 2, stream: 'probe', coverage: 'complete', reasons: [],
                  records: new Map([[record.activity_id, record]]) });
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const el = document.querySelector('.execution-activity .execution-state');
                frames.push({ id: record.activity_id, status: el.dataset.status, settlement,
                  text: el.innerText, tone: el.dataset.tone, color: getComputedStyle(el).color });
              }
              return frames;
            } finally {
              delete store.publish;
              publish.call(store, latest);
            }
          })();
        }
        case 'activity': {
          const store = session.presentation.pages.activity;
          const state = store.getSnapshot();
          const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
          const panel = rect('.execution-activity'), quick = rect('.quick-grid button'), composer = rect('.composer');
          const rows = [...document.querySelectorAll('.execution-activity .execution-row')].map(row => ({
            kind: row.querySelector('.execution-icon')?.dataset.kind, child: row.dataset.child,
            time: row.querySelector('.execution-time')?.textContent, label: row.innerText,
          }));
          return { seconds: session.control.snapshot.activityPresentationSeconds,
            panel: document.querySelector('.execution-activity')?.innerText, rows,
            gaps: panel && quick && composer && [quick.top - panel.bottom, composer.top - quick.bottom],
            coverage: state?.coverage, presenting: state?.presenting,
            messages: [...session.presentation.pages.live?.content?.receipts.values() ?? []]
              .filter(r => r.content?.kind === 'agent_message' && /^Answer [12] with /.test(r.content.text))
              .map(r => ({ id: r.content.id, text: r.content.text, bound: !!r.boundary && r.source.final })),
            records: [...state?.records.values() ?? []] };
        }
        case 'reservation-root-plan': {
          const { config, snapshot } = session.control;
          if (identity.session !== argument.session || snapshot.features?.generation !== argument.generation
            || config.busy) throw Error('Reservation setup requires the original idle configuration owner');
          config.resetDraft();
          config.setDraft({ run_mode: 'direct-run', root: argument.root });
          return config.createPlan().then(() => {
            if (identity.session !== session.control.sessionId
              || session.control.snapshot.features?.generation !== argument.generation)
              throw Error('Reservation setup lost the original session');
            const result = config.progress;
            if (result?.operation !== 'session_config.plan' || !config.plan)
              throw Error('Reservation root plan unavailable: ' + (result?.decodeError ?? result?.code ?? result?.state));
            return result;
          });
        }
        case 'config-trace': {
          if (argument !== identity.session) return [];
          const { config } = session.control;
          const trace = [];
          for (let id = config.progress?.id; id > 0; id--) {
            const r = config.getReceipt(id);
            if (r) trace.unshift({ id, operation: r.operation, phase: r.phase, state: r.state,
              admission: r.admission, code: r.code, decode: r.decodeError,
              plan: r.reply?.plan_status, apply: r.reply?.apply_status,
              fromTarget: r.reply?.changes?.target?.from, target: r.reply?.desired?.target ?? r.reply?.current?.target,
              directorType: typeof r.reply?.resolved?.automatic_language_director });
          }
          return trace;
        }
        case 'refresh-control':
          if (argument !== identity.session) return false;
          void session.control.fresh().catch(() => {});
          return true;
        case 'hold-markdown': {
          const reader = session.presentation.pages.connection;
          if (!reader?.supportsContent) return false;
          const { content } = reader, accept = content.accept;
          const gate = window.markdownGate = { sizes: [] };
          content.accept = function (event, origin) {
            if (event.content_id === 'final') {
              gate.sizes.push(event.text.length);
              if (event.final_fragment) {
                const { stream_id, writer_id, batch, index } = event.anchor;
                gate.key = JSON.stringify([stream_id, writer_id, batch, index]);
                gate.release = () => {
                  delete content.accept;
                  content.accept(event, origin);
                  reader.changed();
                };
                return;
              }
            }
            accept.call(this, event, origin);
          };
          return true;
        }
        case 'markdown-idle': {
          // Let startup writes and the initial fit finish before the isolated
          // cursor sequence. Do not suspend or discard native output.
          const gate = window.markdownGate;
          if (!gate.watches) {
            const changed = () => { gate.last = performance.now(); };
            gate.watches = [terminal.onWriteParsed(changed), terminal.onResize(changed)];
            changed();
          }
          if (session.geometry.fitting || performance.now() - gate.last < 500) return false;
          gate.watches.forEach(watch => watch.dispose());
          return true;
        }
        case 'markdown-cut': return (async () => {
          const view = session.presentation, pages = view.pages, gate = window.markdownGate;
          const receipt = pages.live?.content?.receipts.get(gate.key);
          if (!receipt?.boundary || !receipt.source.final || receipt.content) throw Error('Expected committed body');
          if (argument === 'release') {
            // Read at the parser callback, before another native cursor update.
            await new Promise(resolve => view.write(new TextEncoder().encode('\x1b[2A'), resolve));
          }
          const { first, lines } = pages.capture.snapshot();
          const end = receipt.end - first;
          const rows = Array.from({ length: lines.length }, (_, i) => lines.at(i));
          const cursor = pages.capture.position() - first;
          const state = { end, length: rows.length, cursor, sizes: gate.sizes,
            tail: rows.slice(end - 3).map(row => row.length) };
          if (argument === 'before') {
            gate.before = rows;
            gate.row = terminal.buffer.normal.cursorY + 1;
          }
          if (argument === 'release') {
            state.unchanged = rows.every((row, i) => gate.before[i] === row);
            gate.receipt = receipt;
            gate.release();
          }
          return state;
        })();
        case 'markdown-notice': {
          const view = session.presentation;
          const write = text => new Promise(resolve => view.write(new TextEncoder().encode(text), resolve));
          // Restore the original append point even if the host moved the cursor.
          return write('\x1b[' + window.markdownGate.row + ';1H').then(async () => {
            const { receipt } = window.markdownGate;
            const position = view.pages.capture.position();
            if (position !== receipt.end || terminal.buffer.normal.cursorX !== 0)
              throw Error('Unexpected notice position ' + position + ' vs ' + receipt.end);
            await write('thread notice\r\nordinary output\r\n');
            return true;
          });
        }
        case 'markdown-followup': {
          const { receipt, before } = window.markdownGate;
          const { first, lines } = session.presentation.pages.capture.snapshot();
          const result = { valid: receipt.guards.every(g => g.validity.valid),
            changes: before.slice(0, receipt.end - first).flatMap((line, i) => line === lines.at(i) ? [] : [i]) };
          delete window.markdownGate;
          return result;
        }
        case 'retain-terminal':
          (window.historySessions ??= []).push(session);
          return identity;
        case 'finalize-evidence': {
          const buffer = terminal.buffer.active, rows = [];
          for (let i = 0; i < buffer.length; i++) {
            const line = buffer.getLine(i), text = line.translateToString(true);
            if (!/finaliz|최종|마무리/i.test(text) && !rows.length) continue;
            const colors = new Set();
            for (let x = 0; x < line.length; x++) {
              const cell = line.getCell(x);
              if (cell.getChars().trim()) colors.add(cell.getFgColor().toString(16));
            }
            rows.push({ text: text.slice(0, 110), colors: [...colors], wrap: line.isWrapped });
          }
          return { cols: terminal.cols, rows: rows.slice(0, 24) };
        }
        case 'watch-task-operation': {
          const control = session.control;
          const trace = window.operationTrace = [];
          void control.when(() => {
            const snapshot = control.snapshot;
            const item = [...control.operations.observed.values()].find(op => op.kind === argument);
            const stage = item?.outcome ?? 'waiting';
            const revision = item?.published_revision;
            const attention = snapshot.observation?.attention;
            const prompt = !!(attention?.termination_confirmation_active || attention?.foreground_interaction_active);
            const last = trace.at(-1);
            if (!last || last.stage !== stage || last.revision !== revision || last.prompt !== prompt)
              trace.push({ stage, revision, prompt, failure: item?.failure_code, effect: item?.first_unproven_effect,
                activity: snapshot.activity, time: performance.now(),
                sounds: window.notificationProbe.starts });
            if (item && stage !== 'pending') return true;
          }, 120000);
          return identity;
        }
        case 'trace-settlement': {
          const times = window.settlementTimes;
          const mark = name => { times[name] ??= performance.now(); };
          void session.control.when(() => {
            if (!times.click) return;
            const { activity, features } = session.control.snapshot;
            const receipt = features?.results.find(r => r.operation === 'workload.settle');
            if (!receipt) return;
            if (receipt.state === 'sending') mark('sending');
            if (receipt.state === 'queued') mark('queued');
            if (activity === 'running') mark('running');
            if (receipt.phase === 'completed') {
              mark('completed');
              return true;
            }
          }, argument);
          return identity;
        }
        case 'history-status': {
          const pages = session.presentation.pages;
          const { recovery, work } = session.control;
          const output = (pages.viewer?.restored || argument === 'transcript')
            ? document.querySelector('.mixed-output[aria-hidden="false"]') : undefined;
          const shown = pages.identity(pages.index)?.history;
          const buffer = pages.viewer?.terminal.buffer.normal;
          const rows = buffer && Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i));
          return { identity: { tab, session: session.control.snapshot.runnerSessionId },
            count: pages.count, index: pages.index, selector: pages.latest,
            selected: pages.selector(pages.index),
            rich: output && [...output.querySelectorAll('strong, li, th, td, code')].map(node =>
              [node.tagName, node.innerText]),
            placements: output && [...output.querySelectorAll('.output-image')].map(node =>
              node.matches('figure') ? 'figure' : node.matches('.agent-local-image') ? 'local' : 'inline'),
            visible: terminal.element.checkVisibility({ visibilityProperty: true }),
            current: document.querySelector('.work-pages [aria-current]')?.textContent,
            work: work.restartEvidence, attempts: work.presentedAttempts.length,
            recovery: recovery.contextReconciled, lifecycle: recovery.connectedLifecycle?.disposition,
            state: session.control.snapshot.state, pending: !!pages.cold, history: shown?.incomplete,
            historyReady: work.historyReady, historyAttempted: !!pages.identity(pages.index)?.historyAttempt,
            fallback: pages.identity(pages.index)?.historyFallback, liveOnly: pages.liveOnly === pages.live,
            allocation: work.latestLiveAllocation?.state, eligible: pages.removable(pages.index),
            cold: !!shown,
            bold: output?.querySelectorAll('strong').length,
            headers: output?.querySelectorAll('th').length,
            code: output?.querySelector('code')?.textContent,
            text: output?.isConnected ? output.innerText.trimEnd()
              : rows?.map(row => row.translateToString(true)).join('\n').trimEnd(),
            card: output ? [...output.querySelectorAll('.terminal-line span')].some(span =>
              getComputedStyle(span).backgroundColor === 'rgb(48, 48, 48)')
              : rows?.some(row => row.getCell(0).getBgColor() === 0x303030) };
        }
        case 'short-scrollback':
          terminal.options.scrollback = 100;
          window.pageStart = terminal.registerMarker();
          return terminal.rows;
        case 'start-evicted':
          return window.pageStart?.isDisposed === true;
        case 'live-position': {
          const buffer = terminal.buffer.normal;
          if (argument === 'mark')
            window.reader = terminal.registerMarker(buffer.viewportY - buffer.baseY - buffer.cursorY);
          return { top: buffer.viewportY, bottom: buffer.baseY, anchor: window.reader?.line,
            row: buffer.getLine(buffer.viewportY)?.translateToString(true),
            tail: Array.from({ length: 6 }, (_, i) =>
              buffer.getLine(buffer.baseY + buffer.cursorY - i)?.translateToString(true)).join(' ') };
        }
        case 'hold-parser': {
          const write = terminal.write;
          terminal.write = function (bytes, done) {
            if (!(bytes instanceof Uint8Array)) return write.call(this, bytes, done);
            delete terminal.write;
            window.releaseParser = () => write.call(this, bytes, done);
          };
          return true;
        }
        case 'parser-held': return !!window.releaseParser;
        case 'release-parser':
          window.releaseParser();
          delete window.releaseParser;
          return true;
        case 'page-status': {
          const pages = session.presentation.pages;
          const buffer = (pages.viewer?.terminal ?? terminal).buffer.active;
          return { identity, count: pages.count, batch: pages.batch, pending: pages.pending.length,
            viewport: [buffer.viewportY, buffer.baseY],
            replay: session.control.recovery.history, reason: session.control.recovery.replay?.reason,
            recovered: session.control.recovery.outcome, target: session.control.recovery.connectedReference,
            stream: pages.connection?.stream, bindings: pages.connection?.bindings.size,
            selected: pages.index, liveKey: pages.live?.key, selectedKey: pages.identity(pages.index)?.key,
            occurrences: pages.records.map(p => [p.key, p.selector?.task_number]),
            work: session.control.work.presentedAttempts.map(a => a.work?.state),
            records: pages.records.map((p, i) => [p.selector?.run_mode, p.completed, pages.removable(pages.count - 1 - i)]),
            menu: [...document.querySelectorAll('.hub-context-menu button')].map(b => [b.innerText, b.disabled]),
            supported: session.control.snapshot.presentationSupported, state: session.control.snapshot.state };
        }
        case 'watch-recovered-publication': {
          const control = session.control;
          if (tab !== argument.tab || control.snapshot.runnerSessionId !== argument.session) return false;
          const attempt = control.work.attempts.find(item => item.work?.work_id?.id === argument.workload);
          if (!attempt || attempt.instruction || attempt.work.state !== 'suspended') return false;
          void control.when(() => {
            const work = attempt.work;
            if (!work.result?.published_revision) return;
            return { revision: work.result.published_revision, terminal: work.terminal, event: work.event_id,
              observation: work.observation_id, start: work.started_event_id, admission: attempt.completion };
          }).then(result => { window.recoveredPublication = result; });
          return true;
        }
        case 'start-log-follow-trace': {
          const trace = [], mark = event => {
            const { viewportY, baseY } = terminal.buffer.active;
            const draftLength = session.view.draft?.length ?? 0;
            const prior = trace.at(-1);
            if (event === 'scroll' && prior?.event === 'scroll' && prior.draftLength === draftLength
              && prior.baseY - prior.viewportY === baseY - viewportY) return;
            const rendered = host.querySelector('.xterm-rows');
            const lines = rendered.checkVisibility({ visibilityProperty: true }) ? [...rendered.children] : [];
            const tailRow = lines.findIndex(line => line.textContent.includes('HUB_INSTRUCTION_TAIL'));
            const nextRow = tailRow < 0 ? -1 : lines.findIndex((line, i) => i > tailRow && line.textContent.trim());
            const availableRows = session.presentation.measuredGeometry()?.rows;
            const buffer = terminal.buffer.active;
            const startupRetained = event === 'resize' && Array.from({ length: buffer.length }, (_, i) => i)
              .some(i => buffer.getLine(i)?.translateToString(true).includes(argument));
            const state = { event, viewportY, baseY, rows: terminal.rows,
              startupRetained, page: session.presentation.pages.live?.key,
              draftLength, tailRow, nextRow, availableRows, cursorY: terminal.buffer.active.cursorY,
              tail: tailRow >= 0 };
            if (!prior || Object.keys(state).some(key => state[key] !== prior[key])) trace.push(state);
          };
          const listeners = [terminal.onScroll(() => mark('scroll')), terminal.onResize(() => mark('resize')),
            terminal.onWriteParsed(() => mark('parsed')), terminal.onRender(() => mark('render'))];
          mark('before-submit');
          window.__logFollowTrace = () => {
            listeners.forEach(listener => listener.dispose());
            mark('finished');
            return trace;
          };
          return true;
        }
        case 'finish-log-follow-trace': {
          const trace = window.__logFollowTrace?.();
          delete window.__logFollowTrace;
          return trace;
        }
        case 'stage-reference-fixtures':
          if (identity.tab !== argument.tab || identity.session !== argument.session
            || session.control.snapshot.features?.generation !== argument.generation
            || !session.references.available) return false;
          session.references.select(argument.paths);
          return true;
        case 'drag-selection': {
          if (argument) {
            const buffer = terminal.buffer.active;
            for (let y = buffer.viewportY; y < buffer.viewportY + terminal.rows; y++) {
              const line = buffer.getLine(y)?.translateToString(true);
              if (!line?.startsWith(argument)) continue;
              terminal.select(0, y, argument.length);
              break;
            }
          }
          return terminal.getSelection();
        }
        case 'removal-risk': return session.removalRisk;
        case 'trace-cold-output': {
          if (window.coldOutput) return true;
          const trace = window.coldOutput = { incoming: [], forwarded: [], commits: [], ranges: 0, openings: 0 };
          const recovery = session.control.recovery, receipt = recovery.replayReceipt;
          recovery.replayReceipt = function(reference, options, result) {
            trace.negotiated = options.replay_history;
            trace.receiptAt = trace.ranges;
            return receipt.call(this, reference, options, result);
          };
          for (const [target, method, chunks] of [[session.output, 'receive', trace.incoming],
            [terminal, 'write', trace.forwarded]]) {
            const original = target[method];
            target[method] = function(bytes, ...args) {
              if (bytes instanceof Uint8Array) chunks.push(bytes);
              return original.call(this, bytes, ...args);
            };
          }
          terminal.parser.registerOscHandler(6975, body => {
            const frame = JSON.parse(body);
            if (frame.event === 'coverage') trace.coverage = frame.status;
            if (frame.event === 'range' && frame.origin === 'replay') trace.ranges++;
            if (frame.event === 'work_start') {
              trace.openings++;
              trace.opening = { ranges: trace.ranges, base: terminal.buffer.normal.baseY,
                busy: session.control.recovery.busy, page: !!session.presentation.pages.live };
            }
            if (frame.event === 'commit') trace.commits.push([trace.ranges, terminal.buffer.normal.baseY]);
            return false;
          });
          return true;
        }
        case 'cold-output': {
          const { incoming, forwarded, commits, ...trace } = window.coldOutput;
          const inspect = chunks => {
            const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
            let offset = 0;
            for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
            const output = new TextDecoder().decode(bytes);
            return { bytes, rows: [...output.matchAll(/Record (\d{4})/g)].map(match => Number(match[1])) };
          };
          const raw = inspect(incoming), sent = inspect(forwarded);
          return { ...trace, received: raw.bytes.length, forwarded: sent.bytes.length,
            equal: raw.bytes.length === sent.bytes.length && raw.bytes.every((b, i) => b === sent.bytes[i]),
            markers: raw.rows.length, ordered: raw.rows.every((n, i) => n === i),
            commits: commits.length, lastReplay: commits.find(([count]) => count === trace.ranges) };
        }
        case 'trace-pty-provenance': {
          if (window.__ptyProvenanceTrace) return false;
          const trace = { frames: [], removedRows: 0 };
          terminal.parser.registerOscHandler(6975, body => {
            try {
              const { stream_id, writer_id, batch, index, event, origin, placed, count } = JSON.parse(body);
              trace.frames.push({ stream_id, writer_id, batch, index, event, origin, placed, count });
            } catch { /* Keep malformed metadata out of the retained trace. */ }
            return false;
          });
          terminal._core._bufferService.buffers.normal.lines.onDelete(event => {
            trace.removedRows += event.amount;
          });
          window.__ptyProvenanceTrace = trace;
          return true;
        }
        case 'pty-provenance-state':
          return { stream: session.presentation.provenance.stream, ...window.__ptyProvenanceTrace };
        case 'retire-runner-for-fixture': return (async () => {
          session.control.tabClosing = true;
          if (!await session.process.close()) throw new Error('Original fixture PTY did not settle');
          await session.presentation.drained();
          return true;
        })();
        case 'open-terminal-fixture': return (async () => {
          const previous = window.__terminalFixture?.process;
          if (!session.process.settled || (previous && !previous.settled))
            throw new Error('Retire the exact previous owner before binding the fixture');
          const state = {};
          let first = true;
          const process = new session.process.constructor({ start() {}, receive() {} },
            event => { state.event = event; },
            (bytes, ack) => {
              const provenance = first ? argument.provenance : undefined;
              if (first) session.presentation.beginReplacementOutput(() => {});
              first = false;
              session.presentation.write(bytes, ack, provenance);
            },
            { resize: (cols, rows) => session.presentation.resize(cols, rows),
              gap: () => { state.error = 'Terminal fixture lost output'; } },
            reason => { state.error = String(reason); });
          window.__terminalFixture = { process, state };
          const { cols, rows } = terminal;
          await process.open({ ...argument.request, cols, rows }, {});
          return { id: process.pty?.id, cols, rows, ...state };
        })();
        case 'terminal-fixture-state': return window.__terminalFixture && {
          ...window.__terminalFixture.state, cursor: [terminal.buffer.active.cursorX, terminal.buffer.active.cursorY],
        };
        case 'close-terminal-fixture': return window.__terminalFixture?.process.close();
        case 'retain-work-session': {
          if (identity.tab !== argument.tab || identity.session !== argument.session
            || session.control.snapshot.features?.generation !== argument.generation) return false;
          window.__wg3Observation.workSession = session;
          return true;
        }
        case 'geometry-state': return { usesConPty: session.presentation.usesConPty,
          fit: session.presentation.fit.proposeDimensions(),
          fitting: session.geometry.fitting || session.geometry.fitTimer !== undefined,
          suspended: session.geometry.suspension?.stage ?? false,
          width: host.clientWidth,
          height: host.clientHeight, state: session.control.snapshot.state, rows: terminal.rows, cols: terminal.cols };
        case 'trace-geometry-marker': {
          const trace = window.__geometryTrace = [];
          let marker, preparedToken, parsed;
          terminal.parser.registerOscHandler(6973, token => {
            marker = { token, rows: terminal.rows, cols: terminal.cols };
            return false;
          });
          const originalWrite = terminal.write;
          terminal.write = function(data, callback) {
            return originalWrite.call(this, data, () => {
              if (marker && parsed !== marker) {
                parsed = marker;
                trace.push({ parsed: true, cols: terminal.cols, rows: terminal.rows });
              }
              if (data === '' && callback && window.__holdGeometryFit)
                window.__holdGeometryFit.push(callback);
              else callback?.();
            });
          };
          const callbacks = window.__TAURI_INTERNALS__.callbacks, set = callbacks.set;
          callbacks.set = function(id, callback) {
            return set.call(this, id, reply => {
              if (reply && 'transition_phase' in Object(reply) && 'native_columns' in Object(reply)) {
                const { status, code, transition_phase, native_resize, native_rows, native_columns, native_resize_settled } = reply;
                if (transition_phase === 'preparing') preparedToken = reply.transition;
                trace.push({ status, code, transition_phase, native_resize, native_rows, native_columns, native_resize_settled,
                  cols: terminal.cols, rows: terminal.rows, matchingMarker: parsed?.token === preparedToken });
              }
              return callback(reply);
            });
          };
          return true;
        }
        case 'notification-attention-probe': {
          const { control } = session, snapshot = control.snapshot;
          if (identity.session !== argument.session || snapshot.features?.generation !== argument.generation
            || !control.observationFresh) return false;
          const apply = notificationFeed(control);
          for (const [lifecycle_state, restart_confirmation_required] of argument.phases) {
            const observation = snapshot.observation;
            apply({ kind: 'snapshot', snapshot: { ...snapshot, observation: {
              ...observation, run_mode: 'task-run',
              execution: { ...observation.execution, lifecycle_state },
              attention: { ...observation.attention, restart_confirmation_required },
            }, activity: restart_confirmation_required ? 'attention' : 'running' } });
            if (control.snapshot.observation?.execution.lifecycle_state !== lifecycle_state) return false;
          }
          return true;
        }
        case 'notification-probe': {
          const control = session.control;
          if (identity.session !== argument.session || control.snapshot.features?.generation !== argument.generation
            || !control.observationFresh) return false;
          if (argument.observations) {
            if (argument.activity) {
              const { snapshot } = control;
              notificationFeed(control)({ kind: 'snapshot', snapshot: { ...snapshot, activity: argument.activity,
                observation: { ...snapshot.observation, run_mode: 'issue-run',
                  issue_run_activity_groups: argument.groups,
                  issue_run_user_action: { schema_version: 'issue-run-user-action-v1', status: 'not_required', issue_run_id: 'fixture-issue',
                    state_revision: argument.observations[0].owner_revision, requirements: [] } } } });
            }
            for (const work of argument.observations) {
              control.receive({ kind: 'notification', notification: {
                topic: 'work.changed', payload: { change: 'updated', work },
              } });
              const current = control.work.current;
              if (current?.uncertain || current?.work?.observation_id !== work.observation_id
                || current.work.event_id !== work.event_id) return false;
            }
            return true;
          }
          const settled = argument.settled === true;
          const previous = control.work.current?.work;
          if (settled ? previous?.work_id?.id !== 'fixture-task' || previous.terminal : !!previous) return false;
          const work = { observation_id: 'terminal:1', origin: 'terminal', submission_request_id: null,
            run_mode: 'task-run', state: settled ? 'succeeded' : 'active', admission: 'admitted',
            terminal: settled, outcome: settled ? 'succeeded' : 'pending',
            work_id: { kind: 'task', id: 'fixture-task' }, execution_id: 'fixture-exec',
            event_id: settled ? 3 : 2, started_event_id: 1, owner_revision: 0, owner: 'task_completion', code: '',
            result: { published_revision: 'fixture-publication' } };
          control.receive({ kind: 'notification', notification: {
            topic: 'work.changed', payload: { change: 'updated', work },
          } });
          return control.work.current?.work?.event_id === work.event_id;
        }
        case 'configuration': return identity.session === argument ? session.control.config.actual : null;
        case 'selection-gate': {
          // Read-only connection, configuration and composer state for delivery diagnostics.
          const { control, quick, view } = session, { config } = control;
          return { available: quick.available, uncertain: config.uncertain, viewStatus: view.status,
            closing: view.closing, submitting: view.submitting, submissionUncertain: session.submissionUncertain,
            reservation: !!session.reservation, recoveringCrash: !!session.recoveringCrash,
            assignmentLocked: control.assignmentLocked, restoring: quick.restoration.active, changing: quick.changeActive,
            interactionBusy: quick.confirmation.interactionBusy, continuation: quick.confirmation.hasContinuation, configActivity: config.activity,
            requestAvailable: config.requestAvailable, stopped: control.stopped, tabClosing: control.tabClosing,
            briefBusy: control.brief.busy, briefBlocked: control.brief.blocked, attachmentLocked: control.attachments.locked,
            recoveryBusy: control.recovery.busy, workBusy: control.work.busy, workWriting: control.work.writing };
        }
        case 'hub-selections': return identity.session === argument && session.hubSelections
          ? JSON.parse(JSON.stringify(session.hubSelections.defaults)) : null;
        case 'typed-run-observation': return identity.session === argument.session
          && session.control.snapshot.features?.generation === argument.generation
          ? [...session.control.typedRun.observedRuns] : null;
        case 'submission-state': return identity.session === (argument?.session ?? argument) ? {
          generation: session.control.snapshot.features?.generation,
          detail: session.view.detail, draft: session.view.draft, submitting: session.view.submitting,
          attachmentLocked: session.control.attachments.locked,
          requestedMode: session.requestedRunMode, requestedAccount: !!session.hubSelections?.defaults.accountIdentity,
          requestedTarget: session.hubSelections?.defaults.target,
          work: session.control.work.attempts.filter(attempt => !!attempt.instruction)
            .map(attempt => ({ identity: attempt.identity, requestId: attempt.submissionId,
              matchesInstruction: attempt.instruction === argument?.instruction,
              uncertain: attempt.uncertain, notSent: attempt.notSent,
              receiptState: attempt.submission?.state, receiptCode: attempt.submission?.code,
              dispatchWork: attempt.submission?.reply?.work, evidence: attempt.work })),
          run: session.control.brief.result?.initiation,
        } : null;
        case 'quick-state': {
          const { control, quick } = session;
          if (argument === identity.session) {
            const { config, snapshot } = control, catalog = config.currentCatalog;
            return quick.available && catalog && {
              current: config.settings, effective: snapshot.observation?.selection,
              options: catalog.options, model_catalog_status: catalog.inspection.model_catalog_status,
            };
          }
          return { fresh: control.observationFresh, controlBusy: control.busy, configActivity: control.config.activity,
            optionsRefreshing: control.config.optionsRefreshing, providersRefreshing: control.config.providersRefreshing,
            supportsProviders: control.config.supports('providers'),
            uncertain: control.config.uncertain, recovery: control.recovery.busy, work: control.work.busy,
            assignment: control.assignmentLocked, quick: quick.available, editing: session.hubSelections?.editable,
            loading: control.config.loadingOptions, foreground: session.foregroundInteraction,
            lifecycle: control.snapshot.observation?.execution.lifecycle_state };
        }
        case 'fixture-work':
          if (argument.session !== identity.session) return false;
          session.control.work.receive(argument.event);
          return true;
        case 'restart-evidence': {
          const { work, operations, snapshot } = session.control;
          const observation = snapshot.observation;
          return { decision: session.actions.restart, pending: operations.observedPending,
            activity: snapshot.activity, fresh: session.control.observationFresh,
            execution: observation?.execution, owner: observation?.issue_run_execution_ownership,
            action: observation?.issue_run_user_action, interpreter: observation?.issue_run_execution,
            restart: observation?.commands.find(command => command.text === '/restart'),
            attempts: work.attempts.map(a => ({ status: work.attemptExecution(a), owner: a.work?.owner,
              id: a.work?.work_id, revision: a.work?.owner_revision, state: a.work?.state, outcome: a.work?.outcome })),
            menu: [...document.querySelectorAll('.hub-context-menu [data-context-item]')].map(el => el.dataset.contextItem) };
        }
        case 'state': {
          const view = session.tabView;
          return { identity, process: view.status, activity: view.activity, assignmentAvailable: session.assignmentAvailable,
            generation: session.control.snapshot.presentationGeneration, serial: session.control.snapshot.observationSerial,
            sidebar: document.querySelector('.runner-row.active .status-dot')?.classList[1],
            connection: session.control.snapshot.state, fresh: session.control.observationFresh, controlBusy: session.control.busy,
            observation: session.control.snapshot.observation ?? null,
            connectedLifecycle: session.control.recovery.connectedLifecycle ?? null,
            work: session.control.work.current?.work ?? null };
        }
        case 'scroll': {
          if (argument === 'top') terminal.scrollToTop();
          else if (argument === 'bottom') terminal.scrollToBottom();
          else terminal.scrollLines(argument);
          return { viewportY: terminal.buffer.active.viewportY, baseY: terminal.buffer.active.baseY };
        }
        case 'select-text': {
          const buffer = terminal.buffer.active;
          for (let row = 0; row < buffer.baseY; row++) {
            const col = buffer.getLine(row)?.translateToString(true).indexOf(argument) ?? -1;
            if (col < 0) continue;
            terminal.scrollToLine(row);
            terminal.select(col, row, argument.length);
            return terminal.getSelection();
          }
          return null;
        }
        case 'copy-selection': {
          const clipboardData = new DataTransfer();
          terminal.textarea.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, clipboardData }));
          return clipboardData.getData('text/plain');
        }
        case 'cell-style':
        case 'displayed-rows': {
          const generation = session.control.snapshot.features?.generation;
          if (identity.tab !== argument.tab || identity.session !== argument.session
            || generation !== argument.generation) return null;
          if (operation === 'cell-style') {
            const line = terminal.buffer.active.getLine(argument.line);
            for (let column = 0; line && column < terminal.cols; column++) {
              const cell = line.getCell(column);
              if (cell?.getWidth() && line.translateToString(false, 0, column).length === argument.offset)
                return { rgb: cell.isFgRGB() ? cell.getFgColor() : null, bold: Boolean(cell.isBold()) };
            }
            return null;
          }
          const screen = terminal.element.querySelector('.xterm-screen');
          const viewport = host.getBoundingClientRect();
          if (!screen?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return null;
          return Array.from(screen.querySelectorAll('.xterm-rows > div'), (row, i) => {
            const bounds = row.getBoundingClientRect();
            if (bounds.height <= 0 || bounds.width <= 0 || bounds.top < viewport.top - 1
              || bounds.bottom > viewport.bottom + 1) return null;
            return { index: terminal.buffer.active.viewportY + i,
              text: row.textContent.replaceAll('\u00a0', ' ').trimEnd() };
          }).filter(Boolean);
        }
        case 'buffer': {
          const buffer = terminal.buffer.active;
          const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '');
          const match = typeof argument === 'string' ? lines.findIndex(line => line.includes(argument)) : -1;
          const foreground = match < 0 ? undefined : buffer.getLine(match)?.getCell(lines[match].indexOf(argument))?.getFgColor();
          const background = match < 0 ? undefined : buffer.getLine(match)?.getCell(lines[match].indexOf(argument))?.getBgColor();
          return { full: lines.join('\n'), visible: lines.slice(buffer.viewportY, buffer.viewportY + terminal.rows).join('\n'),
            rows: terminal.rows, cols: terminal.cols, length: buffer.length, baseY: buffer.baseY, viewportY: buffer.viewportY,
            identity, generation: session.control.snapshot.features?.generation,
            ...(foreground === undefined ? {} : { foreground, background }) };
        }
      }
    }
    return null;
  }, operation, argument);
}
