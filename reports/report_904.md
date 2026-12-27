# Task Report

## Task Info
- Task Number: 904
- Task Title: WG5 Windows integration and performance of structured Activity
- Task Title (KR): WG5 구조화된 활동의 Windows 통합 및 성능 검증
- Summary: Fixed the Interpreter label and icon, and stopped Activity rotation and clock ticks during Windows minimization. Native runs verified both fixes. Visible rotation and reloading evicted image previews remain measurable costs.
- Summary (KR): Interpreter 이름과 아이콘을 바로잡고 Windows 최소화 시 활동 회전과 경과 시간 갱신을 멈췄다. 두 수정 모두 네이티브 환경에서 확인했다. 표시 중인 회전 효과와 캐시에서 제거된 이미지의 재로딩 비용은 남아 있다.

## Purpose
- Ensure that Activity remains accurate and responsive during real Runner execution without imposing unnecessary rendering overhead on the Hub or degrading existing terminal and messaging functionality.

## Work
- Hub 903 (`c999482cfeaf0e70eb91c045912921003a8195ed`) displayed Runner's `issue_interpreter` as Agent with a generic icon. Mapped that exact name to the existing Interpreter subject in `executionText.ts`. This also covers peer tooltips and matching role detail. Kept schema and numbering rules intact.
- WebView2 kept reporting a visible document during actual minimization. `Workspace.tsx` now tracks the Windows zero-size event once across tabs. `ExecutionActivity.tsx` combines it with document visibility to gate the existing CSS rotation and shared clock. Restoring reads elapsed time from the current samples. No polling, speed correction, PTY changes or new privileges.
- Fixed the isolated retained Issue fixture's model and effort, used the existing Interpreter timeout for both live waits and included the primary row in native observations. Added regression checks for the real role key, icon, numbering and minimization. Updated `runner_terminals.md` under Structured Activity. Native automation ownership and the spec index stayed current.
- AgentRunnerHub is the sole Product. Its web-app-ui domain is unregistered. The shared Runner panel, rows and icons serve Direct, Task, Issue and specialist work. Adjacent consumers include the terminal and mixed history, pagination, banners, resize control and Quick Settings. No other Product or concept was identified. The Project policy index had no matching specialized change. No Runner or recovery rules changed.
- 공유 활동 패널의 역할 매핑과 최소화 처리를 수정했다. 실제 역할 키와 기본 행을 검증하도록 네이티브 시험을 보완했다. 실행, 복구, 순번, 터미널 크기 조정 및 이미지 캐시 정책은 유지했다.

## Validation
- 독립된 Windows Hub와 실제 Python Runner를 PTY로 연결했다. 제어된 Direct, Task, Issue 실행과 기록 기반 사례를 구분했다. 두 답변은 한 번씩 표시됐고 대기 시 해당 시계만 멈췄다. 아래 수치는 같은 조건에서 회전만 바꾼 결과다. 실제 외부 제공자와 원본 세션은 사용하지 않았다.

### Native setup and revisions

- Windows 11 Pro 10.0.26200, Ryzen 7 6800H (16 logical CPUs), 16 GB, Radeon and RTX 3050 Ti. Shared host with variable load and memory pressure. Nonactivating Tauri 2.12.2 debug build with bundled Vite UI and test-only WebDriver, Edge WebView2 UA 159, 1000 × 702 CSS px at 125%. Executable SHA-256 prefixes `9049e2d88f64` before and `d705c467dc3a` after the Hub fixes. Both built and passed the ordinary native library check. The ordinary dependency graph excluded WebDriver.
- Disposable profiles, local-only Git fixtures and Python 3.12 environments with prompt_toolkit 3.0.53. The staged entry point composed genuine Runner code with test dependencies. Hub launcher, authenticated Local Control, presentation subscription, ConPTY and WebView were real. No installed profile, external notification, live account, original session or retained recovery record was used as a test target.
- Verified Git ancestry of 7368 `391e6524e` (lifecycle and handoff), 7386 `a67d4a840` (recovery and input wait), 7395 `74d5ad2a6` (specialist ancestry) and 7397 `c0813a3f3` (optional role ordinal). Runner HEAD advanced between archives. Controlled producer tests used `669d7c98e`. Initial discovery saw `e03c38652` and initial fixture setup used `5fa6419e2`.
- Native cases 4, 7–9 and 11 used `4ed7491e9` for Direct, projected states, Discussion, CPU and Task. Cases 12, 14 and 15 used `213d56682` for minimization, view restoration and switches. Rebuild case 17 used `f4565c383` for CPU and minimization, including 7407 observation changes. Cases 18 and 19 used `04d412057` for Discussion and switches. All include the four required commits.

### Activity evidence

- Ran eight focused Runner tests covering Direct cleanup, Codex command bursts, Claude messages, delivery handoff, ordinal upserts, failed resume, unconfirmed cleanup and the last Researcher outliving a Worker. All passed. The separate retained Discussion and registration test also passed (269.65 s). Seven focused Chromium tests passed after edits (37.4 s, one worker, `execution-activity.spec.mjs`). These include reduced motion emulation, real pointer drag and the 101-row rendering case with simulated transport.
- **Direct and Task** — Submitted through the Hub composer. Controlled Direct showed one message icon and “Generating response · Running”, returned “done”, then succeeded and retired. Its minimal fixture also showed a recovery verification warning. Controlled Task used a scripted App Server lease and fake interactive input backend. Native Activity displayed one clipboard icon, “Task 2001 · Running · 00:01”, empty detail and no CODEX label. Work succeeded and the panel cleared. This Task fixture had no useful PTY log. Direct and Discussion exercised retained output.
- **ir-190 analogue** — Native `issue-activity` used a registered scripted Interpreter and an independent export. Issue ir-1 → Interpreter had the speech icon and a known parent. At input wait the role retired. Issue remained at 38.750 active seconds while export advanced 00:00 → 00:01. Composer input reached Interpreter #2 in 22.13 s including preparation, same Thread, distinct invocation and Turn. Second wait froze at 60.969 s, export at 00:24, zero lost grants. Each “Checking 1/2” and answer occurred once per Turn in the terminal. Each answer had one bound final receipt and one visible Markdown article, “Answer 1 with **detail**” or “Answer 2 with **detail**”, followed by Source at `https://example.org/1` or `/2`.
- **Controlled state projections** — Captured Runner test records were reissued through the native presentation stream with links and elapsed bases reconstructed. These test Hub presentation of representative states. They do not execute the original incidents, live specialist processes or real cleanup actions.
- **7361/7367** — Task 100 went from “Thread attachment and delivery handoff” to plain Running for both CODEX and CLAUDE, then Interrupt pending and Paused without rotation. Provider labels, duplicate mode roots and generic agent counts were absent. Runner's meaningful Work Group progress still showed Published, Active and Pending totals.
- **ir-192 analogue** — Issue ir-117 and WG-1 showed Blocked for `ISSUE_RUN_ROLE_CHECKPOINT_CONFLICT` and Unsettled for `ISSUE_RUN_COMPUTER_USE_CLEANUP_UNCONFIRMED`. Failed and Interrupted stayed static until replacement, leaving the unrelated export running. An idle unconfirmed receipt showed “Settlement unverified” and `close_native_bridge` with no rotation. No cleanup success was inferred.
- **ir-197 analogue** — E3-R / Task 7391 → Worker #2 → two Researchers, alongside P4 → Worker. The ended caller went through Waiting. Retained E3-R and Worker #2 showed 10:06 with no status or spinner, while the verified Researcher rotated at 08:09. Checking result at 08:48 stopped its rotation. Retirement removed that branch and left P4 running. A controlled generation 3 displayed E3-R #3 and Worker #2 in negotiated schema 2. Omitting the advertised version list in a fresh producer selected schema 1 and displayed E3-R #3 and Worker without a guessed ordinal.

### Terminal and rendering

- Native WebView DOM keyboard and pointer events drove the actual controls. Automatic 152 px, Home 40, Up 80, Down 40, Enter 152, End 443. One, two and expanded stacked fixture banners clamped maximum height to 398, 352 and 322. At the last limit the terminal retained one row, pagination occupied y=188–220 and Activity began at 226. Page 2 was selectable. Body text needed more room. Double-click reset to 152. Tabs independently retained 192 and 40. Both gaps around Quick Settings measured 6 CSS px.
- Counted React root commits via the current fiber pointer, xterm writes, terminal host ResizeObserver callbacks, geometry measurements and resizes. Recorded actual control operations at Runner's geometry handler because native invoke was read-only. These counts exclude individual React function calls and GPU draws. Quiet expanded tree (3.07 s) and Direct (4.11 s) had 3 and 4 commits respectively, consistent with elapsed ticks. Neither produced writes, host changes, measurements or resizes.
- Three 75-move bursts previewed 150 px without terminal or geometry work. Pointer cancellation and Escape kept 152. Release gave one layout, measurement and resize, 7 writes (84 units), 9 commits and a single prepare/apply/status/finish sequence (~92 ms). One earlier startup prepare was rejected and a later one accepted. Each keyboard size change caused one resize.
- Activity scrolled 0 → 104 px in a 112 px viewport, mixed log 12,917 → 0. Scrolling changed eligible indicators without terminal work. Branch hide/show changed 7 ↔ 4 rows and 152 ↔ 148 px with one measurement each, 2/3 commits, no resize, writes or native traffic. Full collapse/expand changed 4 ↔ 1 visible animations, one resize and 7 writes each, 7/8 commits and one four-step handshake each (91/93 ms). In 915 consecutive animation samples the largest frame gap and CSS time advance were both 250.3 ms at playback rate 1. Skipped frames can look like a jump. No compensation was added.
- Native Hub UI recovery in the disposable profile kept the same tab and session and restored page 2 of 7 with “body 6”. Reopening page 1 showed the tab-specific Markdown, 15 bold spans and all three 512 px images. The panel reopened collapsed. No cold recovery of an original session was attempted.

### Spinner comparison

- Same native Direct workflow held at the scripted first notification, with one or two live executions. Verified both owned executions before and after sampling. One selected spinner in either case. Only its CSS animation was disabled. Elapsed labels continued. On/off/off/on for one and off/on/on/off for two, 850 ms settling per window, two 7 s samples per condition. No geometry instrumentation in the CPU windows.
- Means below are process user + kernel seconds divided by wall seconds × 100. One logical CPU = 100%, divide by 16 for host percentage. Checked HWND, descendant PIDs and lifetimes. Final Hub 48552, renderer 43468, WebView GPU process 20892. Runner includes the standby Python process (2 then 3 PIDs), scripted peer overhead and input handling. GPU engine points sum the associated GPU PID's Windows PDH engine percentages at 1 s intervals, then average. They are approximate and cannot establish whole-board load, power or DWM cost.

| Final build | Renderer CPU | Hub CPU | Runner CPU | GPU process CPU | GPU engine points |
|---|---:|---:|---:|---:|---:|
| 1 live, on | 15.84 | 1.00 | 7.14 | 17.96 | 5.29 |
| 1 live, off | 0.45 | 0.78 | 3.35 | 0.45 | 0.06 |
| 2 live, on | 21.42 | 1.34 | 11.82 | 22.09 | 5.83 |
| 2 live, off | 0.45 | 3.12 | 7.03 | 0.22 | 0.06 |

- Renderer plus GPU-process CPU rose by about 2.06 and 2.68 host percentage points with visible rotation. A separate pre-fix run gave renderer on/off 18.49/0.45 and 16.51/0.56. Forcing `will-change: transform` did not help. Short samples and scheduling variance prevent attributing the Hub and Runner differences to CSS. No legacy baseline was used.
- Actual minimization with Win32 IsIconic and Tauri both true still left document visibility at visible. Before the fix, the minimized 7 s sample used 21.20 renderer and 19.64 GPU-process CPU, with 8 commits in 8.20 s. After the fix, both processes and Hub measured zero for that interval, Runner 5.36, no animations and zero commits in 7.73 s. Clock held at 00:43 and restored to 00:54 with rotation. Reduced motion was tested in Chromium emulation only.

### Retained tabs

- Repeated the same 24 switches between two histories and a live Direct execution, first with 2 completed tabs then 12. Added a sweep of the remaining 10 and a return to Direct. Each retained Runner had 7 terminal Work pages including interruption history, 180 long source records per page, 9,189 characters of final Markdown plus summary and tables, and 3 generated-image receipts backed by 247,603-byte fixture PNGs (512 × 320). At 12 tabs this represented 84 pages and 15,120 source records. These were controlled histories through real Runner presentation, verified image reads and PTYs.
- Timed DOM row selection to the second consecutive animation frame showing the selected tab, mounted terminal and correct live status or unique Markdown marker, table and three loaded figures. This estimates a correct paint opportunity, excluding physical input and display scanout. Text timing uses the first correct DOM observation. Nearest-rank milliseconds below cover the rebuilt Hub's case 19 before a later scroll assertion.

| Selected sequence | n | Text median | Full median | Full p95 | Full max | Over 100 ms |
|---|---:|---:|---:|---:|---:|---:|
| 2 retained | 24 | 29.2 | 47.1 | 61.1 | 62.1 | 0 |
| 12 retained, matched | 24 | 29.5 | 51.8 | 2586.7 | 2636.2 | 2 |
| Remaining tabs and Direct | 11 | 33.3 | 2566.3 | 2656.5 | 2656.5 | 10 |

- Click handlers took ≤0.4 ms. Largest frame gaps were 55.9/97.3 ms, with zero/one long task (61 ms). The 22 warm matched switches at 12 tabs had p95 57.9 ms. All 12 slow switches began with three evicted resources. Example from the oldest tab — text at 42 ms, images at 931, 1770 and 2585 ms. The preview states moved from reading/idle/idle to ready/reading/idle to ready/ready/reading to all ready. The earlier build had comparable matched p95 values of 58.8 and 2469.7 ms.

- Repeated with Runner `34210e708` (descendant of `04d412057`, same presentation and Local Control code). Case 20 matched p95 was 34.2 vs 2521.2 ms, warm 51.8 ms. All 12 evicted returns were slow again. The sweep peaked at 2905.4 ms. One 632.7 ms frame gap remains unattributed. The longest observed long task was 67 ms.
- Cases 19 and 20 completed timing, then failed the last offscreen `innerText` assertion after scrolling to the top and paging away and back. The second run reused a cached probe module. Focused case 21 on the same revision distinguished retained DOM from rendered text. At scrollTop 0 the unique Markdown was in `textContent`, absent from `innerText`, with CSS content visibility auto. Returning to the bottom restored the visible marker within the 98 ms observation and showed 15 bold spans, 11 tables and three loaded images. No data loss reproduced.
- Early runs also exposed fixture configuration, startup timeouts, path and pooled-session selection errors and a disappearing console helper during sampling. Repeated the affected checks after correcting the setup or probe. Excluded incomplete windows. All 21 native attempts recorded resource release. Both measurement engines closed and their isolated profiles were removed.

- Inspection corrections — Windows `rg` could not open literal `reports/report_90[23].md` (error 2), `src/hub/Execution*.*` or `src/hub/*ment*.ts` (invalid path, error 123). Retried explicit files or directory globs. File lookups for `src/runner/presentation/presentation_stream.py` and the staged `src/runner/session/local_control/terminal_geometry.py` found no such file. Located the implementations in `session_stream.py` and `interactive/session_controller.py`. Workspace policy reads succeeded.

## Findings
- **Qualified acceptance.** The two demonstrated Hub defects passed focused native rechecks. No Runner defect was established. Visible rotation still costs CPU and GPU time. Changing animation cadence would alter the approved motion. The shared `RunnerImages` cache holds at most 8 previews or 64 MiB and reads one resource at a time per session with two global slots. Faster cold returns require evaluating memory, read contention and verified transfer cost. Kept these bounds and all recovery protections.
- No numerical acceptance threshold was supplied. Live Codex and Claude services, real failed cleanup, original incident timing, hardware scanout, Windows reduced-motion settings and a window already minimized before listener attachment remain unverified. Results describe this Windows debug setup.
- **조건부 수용.** 두 결함은 수정 후 네이티브 재검증을 통과했다. 회전 표시의 CPU·GPU 비용과 이미지 재로딩 지연은 남아 있다. 12개 탭에서 캐시가 비워진 경우 이미지 복원에 약 2.5초가 걸렸다. 원인을 특정하지 못한 프레임 지연도 한 차례 있었다. 표시 방식, 메모리 한도 및 복구 보호는 임의로 변경하지 않았다.
