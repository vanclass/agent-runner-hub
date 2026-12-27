# Task Report

## Task Info
- Task Number: 893
- Task Title: Handle connected recovery observations without a run mode
- Task Title (KR): 실행 모드가 없는 연결 복구 관측 처리
- Summary: Hub now keeps evidence changes transient during confirmed execution. Persistent uncertainty produces one dismissible warning after settlement.
- Summary (KR): 실행 중 증거 변경으로 복구 실패가 기록되지 않도록 수정했다. 실행 종료 후에도 확인되지 않으면 닫을 수 있는 경고 하나만 표시한다.

## Purpose
- Normal execution can still produce misleading recovery failure banners when Runner detects a session-state change and returns an unverified connected observation with run_mode null.

## Work
- Traced `src-tauri/src/desktop_terminal/{recovery,events,features}.rs` through `runnerControl.ts`. Native accepts status `accepted`, connected_version 1, reference_status `unverified`, code `RECOVERY_EVIDENCE_CHANGED`, and null run_mode, reference and lifecycle. `recovery.changed` forwards the validated JSON including status. `recovery.current` serializes an untagged typed reply with null option fields and no inner status. Hub checks accepted state and completed phase on its feature result.
- In `src/hub/RunnerRecovery.ts`, the connected-mode guard excluded null and sent an ordinary observation with saved context to `fail('unverified', …)`. The existing notice now accepts a missing mode only for this evidence-change case. It preserves the saved reference, clears current verification and shares dismissal and one settlement read across alternating qualifiers. No mode or recovery authority is inferred. Runner, transport and restoration guards are unchanged.
- Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. The existing single in-flight read owns reconciliation. No design domain was registered for the Hub tab status stack. No specification impact. `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md` and `runner_terminals.md` already describe this invariant and route to the same consumer and `tests/e2e/runner-auto-recovery.spec.mjs`. Extended that test and `tests/fixtures/runner-transport.mjs` to deliver both shapes.
- 한국어 — 네이티브 이벤트는 원본 상태를 유지하고 현재 조회는 외부 결과에 승인 상태를 담는다. 두 경로 모두 모드가 없으면 기존 임시 알림을 사용하며 저장된 참조를 유지하고 현재 검증만 해제한다. 모드 유무가 바뀌어도 닫기 상태와 재확인 횟수를 유지한다.

## Validation
- Chromium with simulated native transport, `npm run test:e2e`. Before the fix both Issue cases failed (8b6735c6). Interleaved publication left 1 rendered and 1 retained failure during execution, then 0/0 after verified finalization. The null-mode current reply showed “Recovery could not be verified.” After the fix both running and finalized counts were 0/0.
- The focused batch (fe3d4ba2) passed 11 of 12, including `recovery-lifecycle.spec.mjs`, Task settlement, historical and protected targets, explicit failures, save failures and Pure Direct cleanup. The new dismissal step timed out on a collapsed card. Expanded it before dismissal and reran only that case (a26b7203, passed). Its strengthened rerun (c5c7568f) also passed. A mode-less observation invalidated verification during execution without losing the reference. Each unresolved incident used one settlement read and showed 1 warning with 0 retained incidents. Alternation respected dismissal, verified evidence cleared the warning and same-code `identity_conflict` retained its distinct failure.
- `npm run build` passed with a large-chunk advisory. Diff and byte checks passed. Native validation and serialization were inspected in source. Live installed Runner delivery and Windows WebView2 timing remain unverified because these checks used controlled Chromium inputs. No full Issue Run replay.
- 한국어 — 수정 전 실행 중 표시·저장된 실패는 각각 1건이었고 수정 후 실행 중과 종료 후 모두 0건이었다. 미확인 상태가 지속되면 한 번 재조회하고 경고 하나만 표시했다. 닫기 전 펼치도록 테스트를 수정한 뒤 대상 12건이 모두 통과했다. 동일 코드의 신원 충돌은 별도 실패로 남았다. 빌드는 통과했으며 실제 Runner와 Windows WebView2 연동은 검증하지 않았다.
