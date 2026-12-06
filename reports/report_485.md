# Session Report

## 1. Task Info
- Task Number: 485
- Task Title: Verify native Recover warning isolation
- Task Title (KR): 네이티브 Recover 경고 격리 검증
- Summary: Use a disposable IssueRun with invalid index JSON to verify installed Runner Recover diagnostics and Reissue isolation in the Windows Hub.
- Summary (KR): 인덱스 JSON이 잘못된 임시 IssueRun으로 설치된 Runner의 Recover 진단과 Windows Hub의 Reissue 격리를 검증합니다.

## 2. Work Plan
- Extend the existing workload fixture dispatcher to seed a canonical IssueRun and corrupt only its index. Reuse fixture cleanup after the owned Hub exits.
- Capture the Reissue warning baseline, verify the installed Runner diagnostic in Recover, check warning geometry at both native sizes, and compare Reissue after returning.
- Run the focused native case and record cleanup and diagnostic evidence alongside the retained Chromium results.

## 3. Work Summary
- Added a dispatcher operation that uses the existing disposable IssueRun seed, then replaces only its index with invalid JSON. The normal state, Target/source evidence, and approved requirements are preserved.
- Matched the warning rendered by Hub to the installed Runner's read-only Recover result. The native case now recognizes a warning panel as settled discovery, compares the full Reissue warning before and after Recover, and checks expanded warning geometry at both native sizes.
- Reused cleanup-actions after verified owned Hub exit. Its receipt identifies the removed IssueRun and Project registration.
- No specification impact. The fixture and assertions extend the existing case described in `docs/implementation_specs/workload_management.md` and routed by `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md`. The AgentRunnerHub Project Policy Index and Runner Information Retrieval Policy were consulted for the existing request path.

## 4. Validation Evidence
- `npm run test:native:probe -- --case workload-warnings --runner-root D:/Codex/agent-workspace` passed on Windows. Installed Runner reported `JSONDecodeError` for disposable `ir-189` with `Expecting property name enclosed in double quotes`. The incomplete Recover result omitted the fixture candidate, and Hub rendered the matching diagnostic.
- Reissue's original `Diagnostic details` summary and body matched exactly after returning. Its warning was collapsed at both observations and contained no Recover diagnostic.
- The expanded Recover summary and body fit at 1060 × 700 and 667 × 458 WebView pixels. The visible workload list retained 346.25 and 110 pixels of height respectively. The compact body scrolled to the end and neither body overflowed horizontally. The first attempt rejected a subpixel rounding difference between adjacent rectangles. The final measurements confirm both elements fit and the body stays above the list.
- The passing run released the Hub process, listener, and profile. Independent readback confirmed removal of `ir-189`, the fixture source and scratch files, the temporary Project state and registration `HubActions3b85684d0cad`, and the associated task storage path.
- Native evidence is in `temp/native-probe/a5e4fa7f-1d2f-4960-bda8-4ede7c19d1cc/workload-warnings/evidence.json`. Prior Chromium warning isolation and long-content scrolling evidence remains in `reports/report_484.md`. Node and Python syntax checks and `git diff --check` passed.

## 5. User Verification Message
- The Windows Hub showed the disposable IssueRun's real Recover warning at both sizes. Returning to Reissue restored its original collapsed diagnostic, and fixture cleanup was verified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"485","task_workload_id":"af5bda5e8dd846dd87933f6c137d5c53"}
<!-- TASK_END_RUNTIME_METADATA_END -->
