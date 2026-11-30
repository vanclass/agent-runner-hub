# Session Report

## 1. Task Info
- Task Number: 324
- Task Title: Track Runner account usage across the Hub
- Task Title (KR): Hub 전체에서 Runner 계정 사용량 추적
- Summary: Collect authenticated account usage observations across Runner sessions and retain their latest per-field evidence in Hub-local storage.
- Summary (KR): 여러 Runner 세션의 인증된 계정 사용량 관측을 수집하고 필드별 최신 관측값을 Hub 로컬 저장소에 보존한다.

## 2. Work Plan
- Extend the existing negotiated Local Control event stream with the installed Runner account usage topic and project its documented payload.
- Connect every Runner session, including the hidden spare, to a single Hub account usage store. Keep validation, per-field timestamp merging, persistence, restoration and removal in the feature owner.
- Verify native delivery and Hub state behavior with focused fixtures and update the affected implementation specifications.

## 3. Work Summary
- Extended the Windows authenticated Local Control subscription with the advertised account usage topic. The native feature owner allowlists the account payload before forwarding it through the PTY control channel.
- HubAccountUsage owns validation, exact account identity, per-field timestamp merging, the read-only reactive snapshot and versioned origin-local persistence. Hub and Runner session components supply one shared receiver to new, inactive, restored, restarted and hidden sessions. First retained evidence wins timestamp ties. Local removal commits before notifying subscribers and a new event can register the account again.
- Reused the Hub's existing origin-local storage boundary to keep restoration synchronous and avoid a new native IPC state owner. Added a dedicated implementation specification and updated the terminal specification and index. Consulted the AgentRunnerHub Project Policy Index and its Runner Information Retrieval Policy.

## 4. Validation Evidence
- `npm.cmd run build` passed TypeScript and Vite compilation.
- `npm.cmd run test:e2e -- runners.spec.mjs -g "account usage"` passed three Chromium checks. The initial fixture setup lacked the option catalog needed by the Runner creation helper. Enabling the existing Work fixture resolved both setup failures. The final cases exercised early hidden-spare delivery, inactive delivery across account switches, case-sensitive identities, field ordering and partial values, reload restoration, local removal and event-driven re-registration.
- Two Windows `control_handles` tests passed against a synthetic authenticated Runner pipe peer, covering optional topic negotiation, projected payloads, notification delivery and existing control behavior. Two focused native protocol tests passed for coverage repair and Provider observations.

## 5. User Verification Message
- The snapshot and removal operation are ready for sidebar integration. Verification used the Windows authenticated pipe fixture and Chromium with simulated native notifications. Live Provider delivery in an installed Runner and persistence across a packaged WebView relaunch were outside the executed checks.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"324","task_workload_id":"2338263d5b68428a819afd7e059bd1dc"}
<!-- TASK_END_RUNTIME_METADATA_END -->
