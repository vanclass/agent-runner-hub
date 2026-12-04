# Session Report

## 1. Task Info
- Task Number: 418
- Task Title: Verify Runner Startup Input and Attachments
- Task Title (KR): Runner 시작 중 요청 및 첨부 검증
- Summary: Verify automatic delivery of an instruction submitted before readiness and exercise both native attachment paths in the installed Runner.
- Summary (KR): 설치된 Runner에서 준비 전 요청의 자동 전달 및 네이티브 첨부 경로 두 가지를 검증한다.

## 2. Work Plan
- Use the installed Hub and Runner with a supported run mode. Correlate a single startup submission with Work admission and the originating Provider result.
- Exercise native file selection and file drop during startup, record direct observations and exact blockers, and correct only defects demonstrated by these checks.

## 3. Work Summary
- Exercised the current Windows Hub with the ordinary installed Runner. Selected Pure Direct with a task-owned directory to give the startup request a valid destination. Restored the original installed Direct Root preference byte-for-byte under the Runner preference lock after the probe.
- Observed the native Windows file picker opening during startup. Used the existing focus-required Hub probe and a task-owned Windows OLE source to attempt physical file drop. The attachment checks did not demonstrate a product defect, so the task made no product source changes.

## 4. Validation Evidence
- **Startup instruction passed.** Immediately before and after the single Enter, the originating tab `c138c090-a51b-46cf-b43c-5e67dd039dad` was `starting` and Local Control was `connecting`, with no fresh observation. The same tab became PTY session `2`, generation `3`, and admitted exactly one Work request, ID `23`. Its start event was `3` and its terminal event was `5`. The Codex execution `ccfecad9b7a54018bb5ace178afc037a` succeeded and the terminal displayed `HUB_STARTUP_418_READ_ONLY_OK`. No second submission was issued. The probe confirmed execution and listener release and clean Hub exit. Retained evidence is in `temp/native-probe/2857ad3a-ffae-42c4-9717-4a794afe2595/startup-work-418/evidence.json`.
- **Native picker availability verified.** The enabled file control on tab `9f103f81-084b-4e9c-958c-2d7dd1fd5055` opened the Windows file dialog while Local Control was `connecting` before and after invocation. Windows reported dialog class `#32770`, HWND `44242650`, owned by Hub HWND `137560842` in PID `9248`. Native file selection and staging remain unverified. The tool's modal reselection was scoped to the acquired OLE source and returned no eligible Hub dialog. Evidence is retained in `temp/native-probe/a23176cc-6c0f-4f25-9e11-4ccb14cef770/startup-attachments-418/evidence.json`.
- **Native startup drop unverified.** The initial handoff returned `BRIDGE_UNSETTLED` and later delivered a continuation. The owned picker held the foreground during the first source acquisition. Foreground recovery acquired the same OLE source (PID `13200`, HWND `168891118`), but the open modal made the Hub ineligible for drag destination discovery.
- Ran a fresh visible-at-creation Hub probe without a modal, in PID `27248`, HWND `53743202`. The host delivered desktop request `2a01a0f1ed224858894449873f75601e`. Source discovery succeeded, but acquisition returned `DESKTOP_BUSY` with the reason that the request's successor was already delivered. The tool instructed the Turn to end. No drag was issued and the OLE source recorded no drag. Both Hub probes exited normally and released their listeners. The OLE source exited through its own close path. The fresh Hub record is in `temp/native-probe/39427e2d-ac7b-437f-abf2-4e445ff081cc/startup-attachments-418/evidence.json`.

## 5. User Verification Message
- Startup instruction delivery passed on Windows with the ordinary installed Runner. The Windows file dialog opened before Runtime readiness. The remaining observations are selecting and staging a file in that dialog and staging a genuine Windows file drop in a new Runner while Local Control is connecting.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"418","task_workload_id":"d91643dd776d45eb82b2b7aa3d241e5f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
