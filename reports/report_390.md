# Session Report

## 1. Task Info
- Task Number: 390
- Task Title: Concurrent Hub instances with exclusive persistence
- Task Title (KR): 영구 저장소 독점 소유 및 Hub 다중 실행
- Summary: Give one Hub process exclusive access to saved Hub data and initialize concurrent processes with independent in-memory state.
- Summary (KR): Hub 프로세스 하나에 저장 데이터 접근 권한을 부여하고 추가 프로세스는 독립적인 메모리 상태로 초기화합니다.

## 2. Work Plan
- Trace native startup and Hub-owned state, then verify exclusive ownership and release with Windows processes before connecting storage consumers.
- Compose persistent and transient storage at startup, preserve existing formats and Runner integration, and localize the transient title.
- Update the affected implementation specifications and exercise the Windows multi-instance lifecycle against isolated Hub data.

## 3. Work Summary
- Native startup acquires an OS-backed file lock in the Hub app-local data root before Hub stores and webviews are created. The lease determines one process's Persistent Mode. Contending processes use Transient Mode for their entire lifetime.
- Preferences, installation location, workspace and account usage keep their existing formats in Persistent Mode and use an empty memory store in Transient Mode. Native Hub Log applies the same retention and recording rules to both histories.
- The main window updates the transient title in English and Korean. Auxiliary webviews share the instance's profile policy. Transient notification sound selection uses bundled sounds, and clipboard transfer files use process-owned scratch when Runner requires a path.
- Updated the implementation specifications and extended the existing Windows native probe to launch independently owned peers against one isolated Hub persistence scope, using the ordinary installed Runner.

## 4. Validation Evidence
- Before integrating the consumers, a standalone Windows process probe compiled the production ownership primitive. It confirmed exclusive acquisition, release after normal exit and forced termination, and an unchanged mode in an already-running transient process.
- The `instance-storage` native case passed with actual Windows Hub processes sharing one isolated Hub data scope. The original owner and its successor were different processes. The case verified that a transient starts with defaults and empty tabs, account history and logs, accepts settings and installation changes, connects to the existing installed Runner, observes account usage, adds and removes a tab, and captures Hub Log events without writing persistent Hub data.
- The Windows case verified disposal on transient relaunch, English and Korean titles through Win32 window observation, and restoration of the saved installation, settings, ended tab, account fixture and log after the original owner exited. The surviving transient stayed transient. Owned teardown and profile cleanup passed. Earlier attempts exposed live Runner-driven changes to the comparison fixture. The passing case used a saved, ended tab for the byte-for-byte workspace comparison.
- The native installation-entry case, TypeScript compilation, ordinary Windows library check and 27 native harness checks passed. Four Hub Log tests passed in a focused staged test target. The original library test entry could not compile an existing Project Management test whose match omits `Notice::Drained`. The focused target exercised the same Hub Log source and tests.
- Source review verified UTF-8, preserved line endings and existing Korean comments. Runtime validation ran on Windows. macOS runtime behavior was not exercised.
- Multi-instance evidence is in `temp/native-probe/f4e3a199-926a-438d-9720-382213bfbca9/instance-storage/evidence.json`.

## 5. User Verification Message
- Windows verification passed with concurrent Hub windows and the existing Runner installation. A window titled AgentRunnerHub — Transient Instance keeps its settings, workspace, account history and Hub Log for that instance. After the persistent Hub exits, the next launch can restore saved data while any open transient Hub keeps its original mode.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"390","task_workload_id":"d1a92fcffc5848a8a959ceb590579435"}
<!-- TASK_END_RUNTIME_METADATA_END -->
