# Task Report

## Task Info
- Task Number: 974
- Task Title: Keep recent workload export after Runner disconnection
- Task Title (KR): Runner 연결 종료 후에도 최근 작업 내보내기 유지
- Summary: Runner tabs keep offering export of their last confirmed workload after disconnection, exit, restart and recovery, including Design, Art, Language and Subagent. The entry is withdrawn only when Runner confirms the workload is gone. A native Windows run exported a disconnected Design conversation and its ZIP was checked. The other modes were checked in browser tests only.
- Summary (KR): Design, Art, Language, Subagent를 포함한 Runner 탭에서 연결 끊김, 종료, 재시작, 복구 후에도 마지막으로 확인된 작업을 내보낼 수 있습니다. Runner가 작업이 없어졌음을 확인한 경우에만 메뉴가 사라집니다. Windows 실제 실행에서 연결이 끊긴 Design 대화를 내보내고 ZIP 내용을 확인했습니다. 다른 모드는 브라우저 테스트로만 확인했습니다.

## Purpose
Users must be able to export the last completed or last connected workload from a Runner tab.
A DesignRun conversation lost its export menu when Local Control disconnected, even though its previously confirmed workload remained stored and independently exportable.
Restore consistent recent workload export behavior across supported Run Modes without requiring the original Runner connection.

## Work
- Invalidation removed: Design and Art selections were cleared whenever a fresh observation, discussion checkpoint or matching connection was missing. Runner also reports no checkpoint during turns, registration and retention failures, so none of these prove retirement.
- Invalidation retained: a newer confirmed allocation, an adopted or newly verified workload, and work after the conversation moved to another subject. Export is withheld while a newer identity is unresolved. Older Work events, retired connections and replaced sessions cannot restore an earlier selection.
- Deletion: a selection is withdrawn when a cleanup result names the workload, or when a complete inventory has no exportable row for its exact identity. Incomplete inventory and failed lookups keep it. Opening the menu requests no inventory. One read follows only when Runner refuses an exact export as unavailable.

| Mode | Selection source | Retention | Export result |
| --- | --- | --- | --- |
| Design, Art | Exact discussion checkpoint, repository execution, Art workload or adopted run | Advisor turns, checkpoint advances and connection loss | Design discussion ZIP verified natively. Art checked in the browser only |
| Language | Confirmed language_advisor allocation or verified saved reference, separate from the plan discussion ID | Connection loss and plan restoration | Browser only |
| Subagent | Role, workload name and run ID from Work, observation or verified saved reference | Connection loss, Recover and Restart | Browser only |
| Task, Issue, Direct, Pure Direct | Existing sources, unchanged | Existing behavior, plus withdrawal after confirmed deletion | Browser regressions only |

- Updated the Runner terminal, workload management and native automation specifications. No Runner source, archive format or recovery flow changed.

## Validation
- Rendered menu and invoked selection, browser with controlled Runner peers: the final run of the recent work, Product execution, Product control and specialist recovery specs had 89 passed and 14 skipped. It covers the original Design disconnection, discussion takeover by registration or inspection, drafts and unallocated input, stale events, confirmed deletion, and incomplete inventory.
- Related browser suites: workload management 60 passed. Notifications, Runner pool and tab races 118 passed. Language and Subagent roles 38 passed. Art, Design and Runner restarts 162 passed, with one test not run because of the suite time limit. Runner auto recovery, recovery lifecycle and duplicate 106 passed and 1 failed. Tab menu, duplicate and recovery lifecycle 93 passed and 4 failed. The same 5 failures occur on the unmodified baseline.
- Two older expectations, each run for Design and Art, asserted the removed clearing and were changed to the required retention.
- Native management integration and archive, Windows: control-loss-recovery passed on the sixth attempt. With control disconnected and before recovery, the tab menu showed the exact Design run ID and the independent management Worker published the ZIP.
- Archive contents: the ZIP passed its integrity test. The manifest and the single discussion document carried the selected run ID, with 4 history entries. Recovery and a further turn then succeeded.
- Earlier native attempts failed or were blocked by the test setup: shell archive tool, missing management entry in the fixture, and a seeded tab path spelled differently from the root Hub resolved. No product change was needed for them.
- TypeScript check, production build and whitespace check passed.
- Not run: live Provider turns, native archives for modes other than Design discussions, Rust tests (no Rust changes) and the i18n check.

## Findings
- When a Design registration is started from the terminal, Hub does not receive its execution ID. Runner deletes the discussion record at that point, so export of the retained discussion finds nothing and withdraws the entry after a complete lookup. The registration must then be exported from Workload Management.
- Recent selections stay in Hub memory for the tab lifetime. After a Hub restart they return only from verified connection or recovery evidence.
- Management serves one installation per Hub run. Export from a tab of another installation is refused with the existing message to exit Hub first, and the entry is kept.
- Five browser tests fail without this change: one live tab retention test in runner-auto-recovery, and four in runner-tab-menu covering Run after an unknown outcome, Settle preparation, detach actions and Issue report controls.
