# Session Report

## 1. Task Info
- Task Number: 857
- Task Title: Hub background publication and workspace preparation cost reduction
- Task Title (KR): Hub 백그라운드 상태 전파와 저장 준비 비용 절감
- Summary: Implement WG4 so that one Runner change no longer reprojects, reserializes, rescans and rerenders every retained tab.
- Summary (KR): 한 Runner의 변경이 모든 보존 탭의 투영, 직렬화, 알림 검사와 화면 갱신으로 번지지 않도록 WG4의 상태 전파 경로를 정리한다.

## 2. Work Plan
- Trace each consumer of a session change and classify what it needs: durable workspace record, session checkpoint, row view, navigation, notification evidence, or the active Workspace.
- Count publications, tab projections, workspace serializations, storage writes and rendered rows on the WG1 thirty-row fixture before changing the implementation.
- Project and serialize only the changed tab, keep the last committed layout as the comparison baseline, and preserve the atomic write, failed-save retry and shutdown save.
- Keep unchanged row views and collection snapshots referentially stable. Tell subscribers which session changed so that they can skip unrelated tabs. Keep every consumer that relies on changes outside the visible row.
- Limit sidebar and Workspace rendering to changes they can present, then repeat the measurements and run focused persistence, notification, navigation, recovery, and WG2/WG3 checks.

## 3. Work Summary
- Before this change, every session event ran the same whole-Hub path: it projected each tab's durable record, validated and serialized the complete workspace, projected each row, and notified every consumer. The storage write was already skipped when the text was equal, so background work without a durable change paid the full preparation cost for zero writes. Fresh row objects then rendered every sidebar row and the selected Workspace, and the notification and Hub log consumers scanned every tab.
- `RunnerSessions` now publishes the tabs that a change can affect. A session event names its own tab. Pool and Single Entry publications name none. Navigation, restart, restoration, language and closing changes still revalidate every tab. Unchanged rows and the row list keep their references. `RunnerSessions.revision` covers selected-session and shared state that rows do not contain, such as active work for domain deletion, save warnings, restart state and cleanup failures.
- `RunnerWorkspace` keeps the validated text of each unchanged record and compares records and navigation with the last commit. It builds the full document only when something differs. The storage key, format, atomic replacement, warnings and shutdown save are unchanged. After a refused save, the next save reads every tab again, because dismissal and recovery owners can roll back a refused change without another event.
- `RunnerNavigation` copies its metadata only after an order, domain or placement change. `HubWorkNotifications` and `HubLogCapture` examine the named tabs, and notification checkpoints that failed stay eligible for retry on any later publication.
- The sidebar rows are memoized and use one stable handler reference. An open tab menu subscribes to its own tab. The Hub projects navigation only for changed inputs and reuses the selected Workspace while its revision and properties are unchanged. Account usage controls now announce connection availability themselves. They previously depended on incidental Hub renders.
- Three paths changed a retained notice without reporting it and relied on another tab's event to save it: an empty output page, a completed detach and a late Finalize receipt. They now report the change.
- PTY ingestion, parsing, acknowledgements, session checkpoints, work observation, notification receipts, history acquisition and recovery still run for every session regardless of visibility. Runner protocols, provider behavior and Activity animation are untouched. The review of background presentation found no polling to remove. Timers are limited to the expanded account-usage minute tick and the hourly log cleanup.
- Some work still depends on the retained count: a shallow walk of the tab and row lists per publication, a full workspace join on a real durable change, and full revalidation for shared changes. Each Hub render also serializes the sidebar order and the process-window names. Single Entry can present state from any session, so its selected view renders on every publication. Removing the full join needs a per-tab storage format, which is outside this task.
- `docs/implementation_specs/runner_terminals.md` records the publication and save contract. The design domain inventory was empty, and no Workspace project policy applied.

## 4. Validation Evidence
- A temporary probe ran the real Hub in headless Chromium with the fake native transport. It held 28 restored closed tabs plus two live Runners with 1,200 styled rows each. Each stream sent one progress write per 50 ms and one control snapshot per second for 12 seconds. Unmodified commit 764c29a7 and the final source ran back to back on the same machine. Every value below is one 12-second sample. Counts come from a separate instrumented pass.

| Workload, before → after | Main-thread task ms | Script ms | Tab records projected | Row views projected | JSON characters | Rows rendered | Workspace renders |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Idle | 20 → 21 | 5 → 5 | not counted | not counted | not counted | not counted | not counted |
| One background Runner, row changes | 187 → 142 | 131 → 93 | 372 → 24 | 384 → 14 | 1,755,312 → 206,576 | 360 → 12 | 12 → 1 |
| One background Runner, row unchanged | 173 → 92 | 129 → 63 | 372 → 24 | 384 → 12 | 1,755,264 → 120,528 | 360 → 0 | 12 → 0 |
| Two Runners, one selected | 541 → 532 | 188 → 171 | 744 → 48 | 744 → 48 | 3,418,056 → 334,416 | 360 → 24 | 12 → 12 |

- Publications and save attempts did not change: 12 for one Runner and 24 for two. Actual workspace writes were zero before and after, so the saving is in preparation and rendering, not storage. All 240 or 480 output chunks were acknowledged in both revisions, and selecting the background tab afterwards showed its last progress line.
- With 8, 28 and 56 retained tabs, one background Runner projected 132, 372 and 708 tab records before and 24 in each case after. Script time was 117, 131 and 159 ms before and 89, 93 and 96 ms after. JSON text still grows with the count, from 157,148 to 275,792 characters.
- With two active Runners, the total main-thread time is nearly unchanged. Visible terminal parsing, layout and rendering of the selected Runner dominate it. These are Chromium main-thread durations, not Windows process CPU, and small differences are within sample noise.
- Two regression tests were added to `runner-tab-races.spec.mjs`. One checks that a change reads, saves and publishes only its own tab, including durable state outside the row. The other rejects storage writes, confirms that the last commit is kept, then retries every pending change through another tab. It failed when the re-read after refusal was removed.
- Broad Chromium runs covered workspace, navigation, notifications, unread, tab menus, restart, recovery, attachment, pool, Single Entry, account usage, Hub log, preferences, WG2 Markdown reuse and WG3 inactive views. The first batch had 642 passes and 22 failures, the second 1,803 passes and 26 failures. The batches overlap and share those 22 failures. All 26 distinct failures also fail on the unmodified commit at the same assertions. After the last source edit, a focused batch had 225 passes and four of the same failures.
- The pre-existing failures include seven `work-background` cases for direct work observation and three WG3 simulated contract cases. Background unread and continued discovery passed separately in `runner-tabs.spec.mjs`. The failures were not repaired here.
- `npm exec -- tsc --noEmit` and `npm run build` passed. The probe and the baseline export were removed.
- Not verified: minimized-window behavior, because headless Chromium kept the page visible after the minimize request. Native WebView CPU, authenticated Providers and long sessions were also not measured. The production background CPU observation from the WG1 investigation and the temporary Activity acceleration remain open for WG5.

## 5. User Verification Message
- Background Runner 한 개의 상태 변경은 이제 해당 탭만 다시 계산합니다. 탭 30개 환경에서 행이 바뀌지 않는 갱신의 스크립트 시간은 129 ms에서 63 ms로, 행 렌더링은 360회에서 0회로 줄었습니다. 저장 형식, 저장 실패 후 재시도, 알림과 복구 동작은 유지됩니다.
- Runner 두 개가 동시에 출력하고 그중 하나가 화면에 보이면 전체 비용은 거의 줄지 않습니다. 화면에 보이는 터미널의 출력 처리가 대부분을 차지합니다.
- 관련 테스트에서 나온 실패 26건은 수정 전 코드에서도 같은 위치에서 발생합니다. 최소화된 창의 동작과 실제 앱의 CPU 사용량은 확인하지 못했으므로 WG5에서 측정해야 합니다.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"857","task_workload_id":"4d192ab3396c46678939a3881d9a709b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
