# Session Report

## 1. Task Info
- Task Number: 695
- Task Title: Runner tab Subagent selection and role-aware input
- Task Title (KR): Runner 탭 하위 에이전트 역할 선택 및 입력 안내
- Summary: Connect Run Mode Quick Settings and the composer to Runner role discovery, selection and observation.
- Summary (KR): 실행 모드 빠른 설정과 입력창에 Runner 역할 조회, 선택 및 상태 확인을 연결한다.

## 2. Work Plan
- Trace the Task 6826 contracts and extend Hub catalog paging and typed observation.
- Reuse mode settlement and authenticated interactions for role selection and formal input. Keep draft delivery separate from selection.
- Exercise the affected native and renderer paths and inspect the supported Hub window. Update the relevant specifications and record limits and WG03 boundaries.

## 3. Work Summary
- Extended native session_config.rs and features.rs, the renderer runnerConfigContract.ts and RunnerConfigService, and RunnerOptionCatalogs. The existing installation inventory publishes complete role pages keyed by Provider and Hub language, preserving Runner order, availability and capability metadata. No Runner files or Runner language settings changed.
- QuickSettings now offers a subordinate Run Mode page. RunnerRoleSelection coordinates verified Quick Config application, RunnerCommands.runTyped, RunnerTypedRun and RunnerInteraction. Selection uses the live enabled opaque choice only when every role name maps uniquely. Different description languages are allowed. Ambiguous choices stay with the Runner prompt. An unconfirmed response holds the original attempt for observation and explicit status reconciliation.
- Native run.rs and control.rs retain selection receipts and idle role observations. RunnerSession observes the committed role separately from workload identity. RunnerComposer uses capability flags for guidance, RunnerTabSubmission rechecks the destination before Work delivery, and RunnerConfigConfirmation handles /handoff through the existing structured controls.
- Updated runner_session_config.md, runner_terminals.md and the implementation specification index. The role page, completed catalog rows and selection coordinator are reusable. WG03 still owns Single Entry preferences, affinity and automatic application. Project routing used the AgentRunnerHub PROJECT_POLICY_INDEX and runner_information_retrieval_policy.md.

## 4. Validation Evidence
- All 35 focused Rust tests passed across typed Run, Session Config, Subagent observation and interactions. The installed_destination_catalog_discovery acceptance test read ten roles in English and Korean with no agent and with Codex and Claude via authenticated native transport. Codex returned 4 accounts and 3 models. Claude returned 1 account and 15 models.
- TypeScript and the staged native renderer build passed. The final focused Chromium run passed 23 tests including all 11 role cases, Quick Settings, mode compatibility, reservations, account consent, model paging, typed Run, foreground input, Single Entry separation and reference preflight. Results are in test-results/web-app/f35922b0-aa65-4ed7-afa3-77a3b2758103/report/index.html. An earlier typed Run regression exposed an extra empty Enter before settlement. The submission owner now ignores that duplicate and the regression passed.
- Renderer tests covered localized paging identity, keyboard navigation, Back, cancellation, retained image and draft, same-role reuse, explicit new session, ambiguous and stale prompts, unknown outcome reconciliation and applied mode with rejected selection. Role replacement, clearing, Restart preference, recovery and Provider changes used simulated observations. Live CLI, Restart and recovery operations were not repeated.
- In the supported native Hub window the installed Runner supplied ten descriptions. Selecting Design Advisor showed “Run Mode · Design Advisor · Subagent Run · design_advisor” in the tooltip and “Ask a question or attach references.” in the enabled composer with an empty invocation ID. Evidence is in temp/native-probe/59a9d203-f235-428c-83b2-e668a2050b8d/subagent-run/evidence.json and renderer.png.
- Live unbound Design Advisor dialogue, Balance Analyst consultation and Researcher investigation each completed one matching Subagent Turn successfully before the original combined case reached the Versioning boundary. The separate handoff probe opened and cancelled the Researcher structured chooser. Versioning disabled ordinary text and displayed Select report. With the registered AgentRunnerHub Project selected, Runner returned INTERACTION_TOO_LARGE for its report interaction. The native case stopped there. No live report was chosen. A smaller renderer fixture verified the exact current interaction and choice IDs, one /handoff command and draft retention.
- The localization audit returned the same ten findings on the baseline and edited tree, covering Multi in ProjectSettingsScreen and unused project.adapt and hubLog.view translations. No new findings. Git whitespace and changed-file UTF-8 and LF checks passed.

## 5. User Verification Message
- In a Runner tab, open Run Mode and choose Subagent Run. Review the role descriptions, select a role and check the confirmed button name, tooltip and composer guidance. Reselect the role to keep the conversation or use the explicit new-session action. Selection alone should leave the draft intact and start no Turn.
- Formal input and Select report use the authenticated Runner prompt. AgentRunnerHub exceeded Runner's structured interaction size limit during live report selection. A registered Project with a smaller report list is needed to verify the live report choice. Runner and Single Entry role persistence were left unchanged.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"695","task_workload_id":"bde55c20c2ec44fdb90f0500680cbe64"}
<!-- TASK_END_RUNTIME_METADATA_END -->
