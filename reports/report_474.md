# Session Report

## 1. Task Info
- Task Number: 474
- Task Title: Preserve Hub recovery and crash evidence
- Task Title (KR): Hub 복구 및 장애 증거 보존
- Summary: Require eligible Runner lifecycle evidence to confirm uncertain recovery and preserve the failure snapshot if the replacement process exits after a successful recovery receipt.
- Summary (KR): 결과가 불확실한 복구는 Runner의 복구 가능 상태를 확인한 뒤 확정하고, 복구 성공 응답 후 교체 프로세스가 종료되면 장애 기록을 보존한다.

## 2. Work Plan
- Use the same lifecycle eligibility check for initial restoration and connected recovery events. Preserve exact-reference retry on authoritative absence and keep admission correlation for subsequent work.
- Check the replacement process and session state before completing restart or clearing crash evidence. Use the successful Runner receipt directly when the process remains live.
- Extend the existing regression fixtures, run focused browser and applicable native checks, and update the Runner terminal specification.

## 3. Work Summary
- Initial restoration and connected recovery events now require eligible, authoritative lifecycle evidence to confirm the saved exact reference. The check uses the Runner-reported Run Mode, disposition and ownership. Ineligible, in-use or invalid evidence preserves the uncertain attempt and diagnostic. Authoritative absence still permits retry of the saved reference, and a different reference still requires admission of subsequent work.
- Hub checks the replacement process and session before reporting context restoration or retiring a crash snapshot. A completed receipt still settles Runner adoption. The restart regression delivers a nonzero exit after receipt completion and verifies the Failed tab, stable tab ID, exact recovery reference and saved diagnostic.
- Updated the Runner terminal specification under its existing recovery and restart sections. The AgentRunnerHub project policy index selected the Runner Information Retrieval Policy. The changes use existing receipts, connected lifecycle evidence, process state and atomic workspace saves.

## 4. Validation Evidence
- `npm run build` passed TypeScript and Vite compilation. Vite reported its bundle-size warning.
- Chromium recovery and compatibility batch passed 35 focused checks. Mocks exercised exact eligible and ineligible initial recovery, ineligible, in-use, inconsistent and missing lifecycle events, authoritative absence, Task, Issue, Direct and Pure Direct contexts, atomic saves, successor correlation, historical replay, and Workload Management confirmation. The live-replacement cases used only `recovery.recover` and sent no post-success `recovery.current`.
- Chromium restart lifecycle batch passed 15 focused checks covering replacement readiness, transport disconnection, exit settlement, ownership revocation and stable tab identity. The forced exit after receipt completion was verified in the recovery batch through the production Hub code with simulated native transport.
- The Windows native Hub probe built successfully, and the ordinary native library check passed. With installed Runner, `background-workspace` passed native restart and workspace restoration, and `parallel-workspace-recovery` passed exact Direct context recovery, terminal replay and explicit Resume behavior across a Hub restart. Evidence is under `temp/native-probe/b0a5a8b9-dd3b-4430-8fa8-b03e0d4134fc/`.
- The native cases exercised normal process replacement and eligible recovery. The injected ineligible and inconsistent lifecycle evidence and the forced exit between the receipt and restart completion were verified through the Chromium fixtures. These failure scenarios were not induced in installed Runner.

## 5. User Verification Message
- A live replacement can restore an eligible context without a post-success recovery request. If the replacement crashes before restart completes, the Failed tab retains the replacement's exit diagnostic.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"474","task_workload_id":"57eaaf536430406c8f0e893375529536"}
<!-- TASK_END_RUNTIME_METADATA_END -->
