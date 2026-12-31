# Task Report

## Task Info
- Task Number: 975
- Task Title: Export the Design registration started from the Runner terminal
- Task Title (KR): 터미널에서 시작한 Design 등록을 최근 작업 내보내기에 반영
- Summary: When a Design registration starts from the Runner terminal, the tab now offers that registration for export instead of the earlier discussion, and keeps it after completion and control loss. A native Windows run exported the registration from a disconnected tab and its ZIP identity was checked. Runner already supplied the needed identity, so no Runner change is required. Art did not have this gap.
- Summary (KR): Runner 터미널에서 Design 등록을 시작하면 탭의 최근 작업 내보내기가 이전 대화 대신 해당 등록을 가리킵니다. 등록이 끝나거나 제어 연결이 끊겨도 유지됩니다. Windows 실제 실행에서 연결이 끊긴 탭의 등록을 내보내고 ZIP의 식별자를 확인했습니다. 필요한 식별 정보는 Runner가 이미 제공하고 있어 Runner 변경은 필요하지 않습니다. Art에는 같은 문제가 없었습니다.

## Purpose
The recent workload export implementation retains confirmed discussions after disconnection, but a Design registration initiated from the Runner terminal can still leave the tab without its actual latest workload.
Runner retires the previous discussion when registration starts. Hub currently lacks the new execution selection on this path, forcing users to locate the registration through Workload Management.
Complete the approved requirement that the latest confirmed workload remains directly exportable from its Runner tab.

## Work
- Producer evidence: once a registration is bound, Runner names it in `recovery.changed` and `recovery.current` with its own `run_id` and digest, separate from the discussion. The Design observation carries no execution ID, and Hub has no typed Run receipt on this path.
- Hub cause: `RunnerRecovery` exposed connected references only for Direct, Task and Issue. It also dropped the identity of a completed Product because that is no longer a recovery target. `RecentRunnerWork` therefore never saw the registration and kept the deleted discussion.
- Selection: `RunnerRecovery` now exposes the verified connected Product, and the shared Product selection in `RecentRunnerWork` uses it. A reference that differs from the confirmed discussion of the same subject selects the registration. Each verification applies once, so stale evidence cannot displace a later checkpoint or receipt.
- Unresolved identity: without a confirmed discussion, a running turn cannot show whether the new ID is a discussion or a registration. The older export is withheld until Runner reports completion or the conversation is idle.
- Missed updates: Runner sends no recovery event on completion. When an idle Design conversation loses its checkpoint and nothing has named a replacement, `RunnerControl` requests one `recovery.current` read. There is no polling, and opening the menu reads nothing.
- Hub-initiated Runs: an old Run receipt no longer hides a registration started later from the terminal.
- Art: unchanged. Its observation already carries the inspection workload ID, which Hub uses.
- Updated the terminal and native automation specifications. Runner source, the archive format and the export workflow did not change.

## Validation
- Reproduction: three new browser tests fail on the unmodified source, which keeps the discussion selected, and pass with the change.
- Producer check, using Runner's own test harness with a controlled Advisor: during a terminal `/run`, every `recovery.changed` event named the new registration as in use. `recovery.current` later reported the same ID as completed. For Art, the observation and `recovery.current` named the same inspection.
- Native terminal transition, Windows: `/run` typed into the Runner terminal changed the menu from discussion `0fdedb04b5d24ac9a456f5fbc8f1ee8c` to registration `3719af20eebb4183a6590c4e7ead86fc`. Hub sent no Run request.
- Selected identity: it matched the token in Runner's registration journal, and stayed selected after completion and after control was cut.
- Archive: the existing management Worker exported it from the disconnected tab. The ZIP passed its integrity test and contained one completed registration with that token and no discussion. The case also repeated the earlier discussion export and recovery.
- The native case passed on its fourth run. The first was blocked by the shell's archive tool. The second failed its second recovery with `RECOVERY_IDENTITY_MISMATCH`; the extra read added by this task was then separated from the existing settled-turn read, and it did not recur in two further runs. The exact cause was not isolated. The third checked the registration journal before completion, so the test now waits for it.
- Browser, final source: recent work, specialist recovery and Product execution 92 passed. They cover Hub-initiated registration, retained discussions, recovered workloads, delayed Work and stale evidence. Runner auto recovery and Product control 81 passed, 14 skipped and 1 failed. The failure, `a disconnected live tab keeps its Runner until genuine exit`, also occurs on the unmodified source.
- Work notifications and recovery lifecycle had 59 passed before the final refinement of the extra read and were not repeated.
- TypeScript check, production build and whitespace check passed.
- Not run: live Provider turns, a native Art export and the 14 skipped cases that need a Runner checkout setting.

## Findings
- `RECOVERY_IDENTITY_MISMATCH` appeared once when control was cut immediately after a Design turn. Hub had saved a digest that no longer matched the checkpoint, and its single retry with a refreshed digest did not succeed. If it recurs, compare the saved digest with `discussion.json` and check the `workload.actions.resolve` reply.
- If Hub first connects while a registration is already running, export stays unavailable until that turn is idle or completed. Runner's connected reference does not say whether it names a discussion or a registration. An explicit stage field would remove the wait, but it is not needed for the requested behavior.
- The `runner-auto-recovery` test named above still fails without this change and needs its own fix.
