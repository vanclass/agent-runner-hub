# Session Report

## 1. Task Info
- Task Number: 826
- Task Title: Process Management PC-wide CPU and memory summaries
- Task Title (KR): 프로세스 관리 PC 전체 CPU 및 메모리 요약
- Summary: Extend the Windows process sampler and Process Management view so PC-wide CPU and physical memory readings appear beside the deduplicated Hub-family readings in two aligned summary cards, with memory shown as percentage of usable physical memory plus amount, and without memory-share bars.
- Summary (KR): Windows 프로세스 샘플러와 프로세스 관리 화면을 확장하여 PC 전체 CPU 및 물리 메모리 사용량을 중복 제거된 허브 계열 사용량과 함께 정렬된 두 요약 카드에 표시하고, 메모리를 사용 가능한 물리 메모리 대비 백분율과 용량으로 함께 표시하며 메모리 비율 막대를 제거합니다.

## 2. Work Plan
- Policy routing: baseline authorities plus implementation scope/simplicity, user-facing presentation, project policy router (AgentRunnerHub index checked; `runner_information_retrieval_policy.md` does not match), project implementation specification rules, component responsibility/state ownership leaves, Web App (Tauri native), test selection, validation execution safety, document rules, temp artifacts, runtime invocation and browser-use owners as each becomes relevant. Task Manager metric definitions are delegated through `runner_research`.
- Native sampler (`src-tauri/src/desktop_terminal/process_snapshot`): add a `system` object to the snapshot contract with `cpu`, `memoryCapacity` and `memoryUsed`. On Windows read `GetSystemTimes` once per existing sample and keep its idle/total counter in the existing per-generation `Baseline`, so PC CPU = 100 x (delta total - delta idle) / delta total with the same continuity rules as process CPU (first sample, missing observation, processor-count change, nonpositive or decreasing deltas -> unavailable). Read `GlobalMemoryStatusEx`: capacity = `ullTotalPhys` (usable physical memory), used = `ullTotalPhys - ullAvailPhys`; invalid/zero denominators -> unavailable. Per-process CPU and private working set measurement stay unchanged. macOS keeps its native-Hub-only boundary and reports the new system readings as unavailable.
- Frontend (`src/hub/processManagement`): keep the existing ownership tree, deduplicated totals and partial semantics; compute memory percentages from measured private working set / usable physical capacity; render memory as `14.9% (2.38 GiB)` with automatic MiB/GiB selection in rows, groups and summaries; replace the summary with two side-by-side cards (CPU left, Memory right), each with aligned `PC total` and `Hub family` rows, Hub-family values in accent color, amounts as secondary text; remove memory-share bars; keep accessible tooltip headings with concise measurement-basis, physical denominator, partial coverage and Task Manager difference text in English and Korean.
- Tests: extend Rust unit tests for system CPU/memory calculations (initial, missing, invalid denominators, small values) and dedup; update the Chromium e2e spec for the new layout, formats, partial/unavailable states and tooltips; add an ignored Windows measurement probe for actual OS comparison and overhead timing.
- Validation: cargo tests for the process snapshot module, focused Playwright e2e for Process Management, TypeScript build, native Hub probe screenshots at minimum/default/maximized sizes, comparison against Windows performance counters and Task Manager where observable, and sampling overhead measurement.
- Specification: update `docs/implementation_specs/process_management.md` for the new snapshot fields, formulas, layout and macOS boundary.

## 3. Work Summary
- Native snapshot contract (`process_snapshot/mod.rs`): added `system { cpu, memoryCapacity, memoryUsed }` from the same acquisition as the process inventory. No new polling, timer or monitor was introduced, and the one-second deadline, sorting and pinning are unchanged.
- Measurement APIs and formulas (Windows, `windows.rs`). Neither API needs administrator rights.
  - PC CPU uses `GetSystemTimes`: `100 x (dTotal - dIdle) / dTotal`, where `total = kernel + user` and kernel already includes idle. This is the same time-based basis as the unchanged per-process CPU: `100 x d(kernel+user) / elapsed / GetActiveProcessorCount(ALL_PROCESSOR_GROUPS)`.
  - Memory uses `GlobalMemoryStatusEx`. Capacity is `ullTotalPhys` (usable physical memory, excluding hardware-reserved). Used memory is `ullTotalPhys - ullAvailPhys`, and available memory means standby + free + zero pages.
  - Hub-family memory % is the deduplicated measured private-working-set subtotal divided by `ullTotalPhys`. Private working set (`PROCESS_MEMORY_COUNTERS_EX2.PrivateWorkingSetSize`) is unchanged.
- Continuity and honesty rules:
  - The system CPU counter is stored in the existing per-generation `Baseline` (`monitor.rs`, `observe_system`), which is now its source-of-truth owner.
  - System CPU is unavailable in these cases: the first sample, after a missing observation, after a change in processor count, when processor count is zero, when total time does not increase, when counters decrease, or when the idle delta exceeds the total delta.
  - Memory is unavailable when the call fails, capacity is zero, or available memory exceeds capacity. Zero is never substituted.
  - PC CPU is reported unavailable when there is more than one processor group, because Research found that `GetSystemTimes` covers only the calling thread's group.
  - macOS keeps its native-Hub-only boundary and reports all PC readings as unavailable (`macos.rs`).
  - `Cargo.toml` enables the `Win32_System_SystemInformation` feature of `windows-sys`.
- Presentation (`ProcessManagement.tsx`, new `readings.tsx`, `processManagement.css`, `snapshot.ts`):
  - Two side-by-side cards, CPU on the left and Memory on the right. Each has a `PC total` row above a `Hub family` row, and fixed line boxes keep rows aligned across fonts.
  - Percentages are emphasized; Hub-family readings use the existing accent color, and amounts are muted secondary text.
  - Memory reads as `14.9% (2.38 GiB)` in summaries, group subtotals and process rows. Amounts use MiB below 1023.95 MiB and GiB with two decimals at or above that, so 1 GiB minus 1 byte shows `1.00 GiB`, not `1024.0 MiB`. Values in (0, 0.05) show as `<0.1`.
  - Without a capacity, only the amount is shown. "Unavailable" is muted, and the Partial label is kept.
  - The memory-share bars are removed, no gauges were added, and no share of consumed CPU or memory is shown. The tree hierarchy, PID deduplication and partial semantics are unchanged. The tree root label changed from "Observed total" to "Hub family", which is distinct from the Agent Runner Hub row.
- Localization (en/ko): added `memory`, `pcTotal` and `hubFamily`, and removed `observed`. Rewrote `cpuHelp`, `note` and `residentNote` to cover:
  - the time-based CPU basis;
  - the usable-physical-memory denominator;
  - modified and compressed pages counting as used;
  - private working set and partial coverage (WebView2 sharing, Crashpad);
  - Task Manager differences: older builds and the CPU Utility column are frequency-scaled, and the Performance header shows installed memory.
- Research (`runner_research`, status sufficient) established the Task Manager definitions used in the tooltips. It corrected one of my draft claims: Task Manager's "In use" figure appears to be Total - Available, so it includes modified pages.
- Tests:
  - `windows_tests.rs`: added `physical_memory_requires_valid_capacity` and `system_cpu_follows_process_continuity`, plus the ignored `host_system_readings` probe that prints readings and overhead.
  - `tests/e2e/process-management.spec.mjs`: updated for the new snapshot field, card and row structure, alignment, formats, small and unavailable values, and tooltips.
  - `tests/native/webdriver/process-management.mjs`: parses the new formats and checks that each percentage matches its amount. Added Windows counter and per-PID comparison (`windows.json`) and layout captures at minimum, default and maximized sizes in en/default theme and ko/black.
- Specification decision: updated the existing specification `docs/implementation_specs/process_management.md` (snapshot PC readings, formulas, processor-group boundary, memory format, card layout, bar removal, macOS boundary, checks). The index route in `IMPLEMENTATION_SPEC_INDEX.md` remains accurate and unchanged.
- Policy evidence: checked the AgentRunnerHub project policy index. `runner_information_retrieval_policy.md` did not match, so no project policy documents were loaded.
- Cleanup: removed the task-generated untracked `src-tauri/Cargo.lock` and all scratch helpers and logs. Retained native evidence:
  - `temp/native-probe/3b3d12b7-664c-4628-b710-6c262261ec4e/` (diagnostic pass);
  - `temp/native-probe/process-layout-1797661056774/` (six screenshots and `windows.json`);
  - `temp/native-probe/58704322-2b7e-4ed5-bc0e-89ad669b36ff/` (stacking-failure record).

## 4. Validation Evidence
- Rust focused tests: `cargo test --offline -q --manifest-path src-tauri/Cargo.toml --lib --features desktop-terminal,native-io process_snapshot` gave 8 passed and 2 ignored, which are the installed-Runner flow and the host probe.
  - The deterministic cases cover: 25% normal; `1e-4`% small value; first sample; zero denominator; decreasing total; idle greater than total; missing observation followed by a broken baseline; 100%; processor-count change; zero processors.
  - Memory cases cover: failed call, zero capacity, normal 16/12 GiB, fully available, and available greater than capacity.
  - The existing shared-PID dedup, identity, continuity and EX2 tests still pass.
- TypeScript: `npx tsc --noEmit -p .` passed.
- Chromium e2e: `npm run test:e2e -- tests/e2e/process-management.spec.mjs` gave 7/7 passed after the final CSS and locale changes. Covered:
  - card order and side-by-side placement, plus row alignment;
  - format examples: `40.0%`, `Partial 8.0%`, `60.0% (6.0 MiB)`, `14.9% (2.38 GiB)`, `<0.1% (5.0 MiB)`, `100.0% (1.00 GiB)` for 1 GiB minus 1 byte, and amount-only `0.0 MiB` without a capacity;
  - unavailable PC readings, Partial labels, bar removal and English tooltip content;
  - keyboard and pointer tooltip behavior at 500x400 and 820x620;
  - minimum-size membership stability and no overflow;
  - reopen generation isolation, deadline skipping and hidden suspension;
  - the Korean, black-theme compact resident case (macOS-like, all PC readings unavailable).
- i18n: `npm run test:i18n` reported 3 pass and 1 fail. The failure lists unused keys `lifecycle.observationDiagnostic` and `runtime.control.compatibility`, both present at HEAD and untouched by this diff. I classify this as evidenced unrelated and did not repair it. The new and removed processManagement keys are consistent in en/ko, and the JSON parses.
- Actual Windows OS comparison, host probe (build 26200.9974, 16 logical processors, one processor group). The ignored `host_system_readings` test ran alongside `Get-Counter` with 1 s intervals.
  - PC CPU vs `\Processor(_Total)\% Processor Time` on aligned intervals: 38.31 vs 38.19, 31.01 vs 32.15, 16.42 vs 17.10, 16.88 vs 16.13, 31.93 vs 31.51 (all within 1.2 points).
  - `% Processor Utility` read 48.78, 27.34, 13.89, 16.28 and 38.79 on the same intervals. That is up to 10.5 points away: a legitimate difference, since Utility is frequency-scaled.
  - Capacity was 16,310,079,488 bytes, equal to `Win32_ComputerSystem.TotalPhysicalMemory`.
  - Implied available memory matched `\Memory\Available Bytes` within about 3 to 4 MB (for example 4,667,965,440 vs 4,671,754,240).
- Overhead (unoptimized test build, 1000-call average): the system observation (`GetSystemTimes` + `GlobalMemoryStatusEx`) took 70 µs per sample, against 44 µs for one existing per-process read. A sample with about 30 processes spends about 1.3 ms on process reads, so the addition is roughly +5%; I judge this not material. In the native run, sample round-trips peaked at 7 ms.
- Native Hub probe (`npm run test:native:probe -- --case process-management --runner-root <Workspace>`, an isolated Hub with real Runner tabs, a standby pool and promotion). Four full runs failed and one diagnostic run passed.
  - Run 1 failed my new strict row-alignment assertion at default size in Korean: the card titles fell back to a font with a different line box. I fixed this by pinning line heights.
  - Runs 2 to 4 failed in the pre-existing `process-stacking.ps1` window-order check. Run 2 failed at unpinned; runs 3 and 4 failed at the first pinned check, with the process window carrying topmost style `40118` yet ordered below a non-topmost peer.
  - Runs 3 and 4 failed before any new test step executed, and pinning code is untouched; run 1 had passed both stacking checks. This window-ordering check is unresolved and environment-dependent on this desktop, and is not attributed to this change.
  - I then ran a temporary diagnostic variant that replaced only the stacking-script call with a stub, and restored the file afterwards (byte-compare confirmed). It passed in 76 s, with outcome passed, resources released and no native input. Retained in `temp/native-probe/3b3d12b7-664c-4628-b710-6c262261ec4e`.
- What the diagnostic native run verified:
  - setup window, read-only guard, Runner attribution with tab rename, standby promotion keeping its PID, `/help`, exit removal, tray hide, and theme/language following;
  - pin aria toggling (but not its window-stacking order);
  - minimized suspension: no requests while minimized, and resume used `fresh=true` with process and PC CPU both null for the new baseline;
  - one-second sampling: 10 samples at 994 to 1009 ms intervals, one in flight, main-window IPC max 8 ms;
  - group sums and rounding consistency, and per-row percentage matching amount/capacity for 30, 34 and 25 leaves.
- Native layout evidence: `temp/native-probe/process-layout-1797661056774/` holds screenshots at 487x363 (minimum), 807x583 (default) and 1536x794 (maximized) in en/default theme and ko/black. Cards were side by side with rows aligned and no overflow at every size. Examples: `21.1% | Partial 0.6% | 68.1% (10.35 GiB) | Partial 3.5% (551.0 MiB)` and `27.6% | 일부 2.7% | 74.6% (11.33 GiB) | 일부 5.0% (770.1 MiB)`.
- Native Windows comparison (`windows.json`, 5 s window): usable capacity equals TotalPhysicalMemory.
  - Hub-shown used memory vs counter (Total - Available): 11265/11283, 11298/11267, 11291/11333 and 11345/11372 MiB, consistent within sampling drift.
  - CPU means: Hub PC 41.7, `% Processor Time` 39.0, `% Processor Utility` 52.8. The per-sample spread comes from about 1 s window misalignment while PowerShell started.
  - Per-PID private working set vs WMI `WorkingSetPrivate` read seconds later: exact for stable processes (for example 9.0/9.00, 17.8/17.78, 107.0/106.99 MiB). WebView and Runner python drifted by up to 5 MiB between reads, a legitimate timing difference.
- Task Manager readings: unavailable evidence. Task Manager was already open as a user-owned window. Computer Use here provides input only, not screen capture, and controlling or capturing the user's process or desktop is outside the validation boundary. Comparison therefore used the OS counters that Research maps to Task Manager's definitions:
  - CPU: Processes and Performance pages use time-based "standard metrics" on builds with the 2025 change (an inference; Microsoft does not name the counter). Older builds and the Details "CPU Utility" column use frequency-scaled Utility.
  - Memory: Memory column = active private working set; "In use" = Total - Available; the Performance header shows installed memory.
  - I did not observe which CPU metric this machine's Task Manager uses.
- Not verified:
  - macOS runtime: no host, and the code is not compiled here.
  - Systems with more than 64 logical processors: the unavailable path is code-reviewed only.
  - Pinned and unpinned window-stacking order: the pre-existing check failed as described above.

## 5. User Verification Message
- Open Tools > Process Management on Windows. Above the table, the CPU card (left) and Memory card (right) each show `PC total` above `Hub family`. Memory reads like `14.9% (2.38 GiB)`, and the memory bars are gone.
- Hover or focus the `?` next to CPU and Memory to read the measurement explanations, including the Task Manager differences.
- Optional comparison: in Task Manager's Details tab, the "Memory (private working set)" column for a listed PID should match the row's amount. If Task Manager's CPU differs while its "CPU Utility" column is in use, or on an older build, that is the expected frequency-scaled difference.
- Known open item: on this desktop, the existing native "Always on top" stacking-order check failed intermittently. Pinning code was not changed, but please confirm the pin toggle still keeps the window above other windows.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"826","task_workload_id":"4893533561444b1f8259855c075a2e89"}
<!-- TASK_END_RUNTIME_METADATA_END -->
