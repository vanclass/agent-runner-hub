# Session Report

## 1. Task Info
- Task Number: 858
- Task Title: Final Hub performance integration and residual terminal rendering work
- Task Title (KR): Hub 성능 개선 최종 통합과 남은 터미널 렌더링 비용 절감
- Summary: Profile the active two-Runner case after WG2 to WG4, remove demonstrated waste in active output presentation, and consolidate the results of the performance plan.
- Summary (KR): WG2~WG4 이후에도 비용이 남은 Runner 두 개 동시 출력 상황을 분석해 불필요한 화면 처리를 줄이고, 전체 성능 개선 결과를 종합한다.

## 2. Work Plan
- Rebuild the WG4 workload on the current source: 28 retained tabs and two live Runners, 50 ms progress writes and one control snapshot per second. Attribute its main-thread time to script, style, layout, paint and named functions.
- Repeat the attribution with a mixed log and with a history page in front of the live terminal. In both, check for rendering of rows that nobody can see.
- Check the leftover candidates (list walks, sidebar order and process names, Single Entry publication, account availability) and change only those with a measurable share.
- Change the owner of each demonstrated waste. Keep parsing, acknowledgement, ordering, history, selection, search and scroll behavior.
- Compare before and after on the same machine, check resource counts over repeated switching, and try native WebView measurement and minimized operation where existing tooling allows.
- Run focused regression checks for the changed paths and assess the three original observations separately.

## 3. Work Summary
### What changed
- A mixed log or a history page covers the live terminal, and the covered terminal kept rebuilding rows that nobody could see. `src/hub/terminalRendering.ts` now stops row updates while the terminal is covered or detached. Parsing, page capture and acknowledgements continue.
- When the user returned to a tab, the first painted frame usually still showed the output from the moment the tab was left, and the next frame jumped to the current output. The terminal now queues its current rows before that first frame.
- After every scroll, xterm redrew all rows for the selection, even with nothing selected and even while its rendering was paused. That redraw now runs only when a selection exists or has to be cleared.
- Every live update of a text-only mixed log made React visit all mounted rows to look for images. Text-only logs no longer trigger that visit.
- Page navigation buttons no longer render on every live output frame. They render when the page list, the selection or the language changes.
- Terminal rows have a fixed size, so `hub.css` now limits a changed row's layout to that row.
- Costs: `terminalRendering.ts` depends on private xterm 6 members. If a later version changes them, the shape check turns the optimization off and xterm behaves as before. No cache or retained view was added.
- `docs/implementation_specs/runner_terminals.md` describes the covered-terminal behavior. The design domain inventory was empty and no Workspace project policy applied.

### Candidates left unchanged
- In a 20-second profile of two active Runners (815 ms busy), saving the workspace took about 3 to 4 ms and rendering the sidebar 12 ms. Process-name and account-availability work stayed below the 2.7 ms listing cutoff. None of these justified a change.

### Results of the whole plan
| Group | Result | Boundary |
| --- | --- | --- |
| WG1 | Found repeated view rebuilding on tab switches and whole-list work on each state change | Investigation only |
| WG2 | Repeated Markdown parsing for the same message on three tab returns: 6 → 0 | Parser call count, not time |
| WG3 | Click to visible mixed log: 74.9 → 30.3 ms. Ordinary log: 19.8 → 16.0 ms | DOM availability in headless Chromium |
| WG4 | Script time for one background Runner with an unchanged row: 129 → 63 ms per 12 s. Two active Runners: total almost unchanged (541 → 532 ms) | Chromium main thread, single samples |
| WG5 | Two Runners streaming lines: renderer CPU about 21% lower in the native WebView. Covered live terminal: main-thread time 71 to 82% lower. Stale first frame fixed | Native process CPU for the first result, Chromium for the others |

These figures come from different fixtures and sessions, so they cannot be added into one total.

### The three original observations
1. **Sustained renderer CPU**
   - Confirmed: lower cost for line output, mixed logs and covered terminals.
   - Unresolved: with two Runners that only redraw a progress line, native CPU did not change measurably.
   - Unavailable: the original 7.1% reading was never reproduced, and the installed Hub is a build from before WG2.
   - Uncertain: how much of the improvement appears under the user's real mix of work.
2. **Delayed tab switching**
   - Confirmed: WG3 shortened the wait for a mixed log. WG5 made the first frame current but did not make it arrive sooner.
   - Unresolved: image logs, logs evicted from the hidden view and cold history still rebuild on return.
   - Unavailable: time to physical display, and switching time in the installed Hub.
   - Uncertain: whether the delay the user saw came from these causes.
3. **Temporary Activity acceleration**
   - Confirmed: the old-frame-then-jump sequence on return existed and is gone in the fixture. No speed correction was added.
   - Unresolved: the original symptom was never reproduced.
   - Unavailable: a recording that links the real animation to output timing.
   - Uncertain: the jump could look like a brief acceleration, but nothing shows that it was the cause.

### Remaining costs
- Necessary: parsing and acknowledging output from every Runner, drawing changed rows of the visible terminal, and browser paint.
- A visible mixed log is the most expensive remaining display. Each update still lays out about 4,000 objects.

### Improvements that need a user decision
| Option | Expected benefit | Affected behavior | Alternative |
| --- | --- | --- | --- |
| Pause display while the window is minimized | Most of the drawing cost while minimized. The native probe kept drawing in that state | Taskbar previews would go stale. Hiding the whole WebView can also slow its timers, which could delay output acknowledgement | Pause only terminal row drawing |
| Lay out only the visible part of a mixed log | Lower layout cost for long mixed logs | Scroll height, position restore, search and selection could shift | Keep the current layout |
| GPU or canvas terminal renderer | Lower row-drawing cost for the visible terminal | Fonts, selection, accessibility and graphics memory | Keep the DOM renderer |
| Keep more hidden views, including images | Faster return to older tabs | Higher memory use and longer image lifetimes | Keep one text view |
| Store each tab separately | Avoids joining the whole workspace on a real change. Measured cost is only a few milliseconds | Storage format and recovery | Keep the current format |

### Assessment
- The plan removed the repeated work that was found, and the gains are measurable for streaming and mixed output. It does not establish that the production CPU, switching or Activity symptoms are resolved, because they were not reproduced and the new code has not run in the installed Hub.

## 4. Validation Evidence
### Native WebView2 CPU
- An isolated debug build ran in its own window and data profile with two fixture Runners of 1,200 rows each. It used synthetic output and no Provider. The unmodified commit ran first, then the final source. Each value is one sample of renderer process CPU seconds.

| Workload | Window | Before | After |
| --- | ---: | ---: | ---: |
| Idle | about 31 s | 0.13, 0.00 | 0.19, 0.00 |
| Background Runner, progress line | about 31 s | 0.25, 0.22 | 0.28, 0.20 |
| Background Runner, line output | about 31 s | 1.56, 1.75 | 0.72, 0.64 |
| Two Runners, progress line | about 41 s | 2.30, 3.00 | 2.44, 2.58 |
| Two Runners, line output | about 41 s | 5.89, 5.58 | 4.30, 4.70 |
| Two Runners, progress line, minimized | about 31 s | 2.00 | 1.81 |

- For two Runners with line output this is about 14% → 11% of one core, or 0.87% → 0.69% of the 16-processor machine. GPU process CPU did not change clearly. Renderer private memory ranged from 74 to 134 MiB before and 85 to 122 MiB after.
- While minimized, the page still reported itself visible and kept producing animation frames. The minimized state itself was confirmed only in the final run. The restore step left the window minimized, so restore was not measured.

### Headless Chromium comparison
- The fixture held 28 empty retained tabs and two live Runners with 1,200 rows. The one-Runner mixed and history cases used the same 28 empty tabs. Both versions alternated on the same machine. Values are main-thread milliseconds per 12 seconds, as the median of three samples with the range in brackets.

| Workload | Before | After |
| --- | ---: | ---: |
| Idle | 1 | 1 |
| Background Runner, progress | 112 [110–120] | 133 [131–144] |
| Visible Runner, progress and state changes | 545 [513–620] | 488 [484–535] |
| Two Runners, progress and state changes | 556 [516–642] | 515 [486–554] |
| Two Runners, progress only | 481 [452–501] | 417 [386–438] |
| Mixed log visible, progress | 1,003 [922–1,125] | 787 [703–854] |
| Mixed log visible, line output | 1,632 [1,505–2,151] | 1,250 [1,129–1,404] |
| History page in front, progress behind | 455 [425–461] | 82 [78–82] |
| History page in front, line output behind | 946 [903–972] | 270 [267–277] |

- The background progress case was slower after the change. The unmodified code also measured 131 to 133 ms when it ran from the main directory, so the directory is the likely reason. This was not confirmed.
- Line output without a mixed log had two samples per version: background Runner 480 and 506 → 125 and 154, two Runners 979 and 1,130 → 855 and 894, one visible Runner 814 and 867 → 792 and 875 (no clear change).
- Renderer process CPU over 40 seconds, two samples each: progress 3.37 and 4.36 → 3.03 and 3.01 s, line output 7.83 and 9.35 → 5.06 and 5.77 s.
- First painted frame after returning to a tab, 12 returns in each of three rounds: before, about 10 or 11 of 12 showed old output, 29 to 49 updates behind. After, every frame was at most 3 updates behind. The frame arrived after about 15 to 17 ms in both versions.
- All output chunks were acknowledged in the Chromium comparison. In the native samples, sent and acknowledged counts differed by at most two at the moment of reading.
- Resource check: 160 switches among four populated Runners while two produced output. Listeners stayed at 386, observers at 4 and attached terminals at 1. DOM nodes stayed between 1,234 and 1,275 and the heap between 20.5 and 21.3 MiB. No images were present in this check.

### Installed Hub
- A read-only 60-second sample of the running Hub showed 6.5 s of renderer CPU, 0.68% of the machine, and 118 to 130 MiB of private memory. This build predates WG2 and its workload was unknown. It is a reference point only and says nothing about the new code.

### Regression checks
- `work-pages`, `log-viewport`, `pty-viewport`, `runner-pty-provenance` and `page-history`: 136 passed. They cover selection, search, scroll, history, Markdown, images, composer and hidden-view release.
- Two tests were added to `work-pages.spec.mjs`. The covered and inactive terminal test fails on the unmodified commit. The selection test passes on both.
- `runner-tabs` and `runner-tab-races`: 82 passed and 6 failed. The same six tests fail at the same assertions on the unmodified commit. They were not repaired.
- Native cases `runner-live-coverage`, `runner-work-pages` and `page-latency` passed. Page changes inside a tab took about the same time in both versions, for example 14 ms for a repeated page.
- Native case `mixed-resize` failed because two bold texts read as empty. It fails the same way on the unmodified commit. The cause was not investigated.
- `npm exec -- tsc --noEmit` and `npm run build` passed.

### Not verified
- Thirty populated histories: retained tabs other than the live Runners were empty records.
- Native CPU for mixed logs, history pages and about 30 retained tabs. The native fixture had two ordinary Runners.
- Switching time for completed or interrupted work was not measured again. The regression runs cover the behavior, and WG3 timed only a simulated exit.
- Restore after minimizing, physical display timing, authenticated Providers and long sessions.
- Notification, unread, persistence and restart suites were not repeated in full, because this change does not touch their code.

### Incident during testing
- A dependency install in the comparison copy emptied this worktree's `node_modules` through a directory link. The folder is ignored by Git and was reinstalled from the lockfile. Tracked files and the main repository were not affected. All comparison copies and probes were removed.

## 5. User Verification Message
- Runner 두 개가 동시에 여러 줄을 계속 출력할 때, 별도로 빌드한 실제 WebView2 환경에서 렌더러 CPU 사용량이 약 21% 줄었습니다. 진행 표시 한 줄만 갱신할 때는 뚜렷한 차이가 없었습니다.
- 탭으로 돌아오면 첫 화면에 이전 출력이 잠깐 보인 뒤 최신 출력으로 바뀌던 문제를 고쳤습니다. 이 현상이 Activity가 잠시 빨라 보이던 원인인지는 확인하지 못했습니다.
- 처음 보고된 CPU 7.1%, 탭 전환 지연, Activity 가속은 실제 사용 환경에서 재현하지 못했습니다. 현재 설치된 Hub는 이번 개선이 들어가기 전 빌드이므로, 새 빌드를 설치한 뒤 평소 작업에서 세 증상이 남아 있는지 확인해 주세요.
- 관련 테스트에서 7건이 실패했습니다(브라우저 6건, 네이티브 1건). 모두 수정 전 코드에서도 똑같이 실패합니다.
- 창을 최소화해도 화면 처리가 계속됩니다. 이를 멈추면 CPU를 더 줄일 수 있지만 작업 표시줄 미리보기가 갱신되지 않을 수 있어 적용하지 않았습니다. 적용 여부는 결정이 필요합니다.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"858","task_workload_id":"beee924ca9414557b02f83ae4209dad7"}
<!-- TASK_END_RUNTIME_METADATA_END -->
