# Session Report

## 1. Task Info
- Task Number: 505
- Task Title: Windows Hub text drag-and-drop feasibility
- Task Title (KR): Windows Hub 텍스트 드래그 앤 드롭 가능성 검증
- Summary: Classify standard plain-text drag and drop from the Hub WebView2 into both instruction composers and a dedicated external editor, including drag feedback.
- Summary (KR): Hub WebView2에서 두 지시문 입력란과 전용 외부 편집기로 일반 텍스트를 드래그 앤 드롭할 수 있는지 확인하고 드래그 미리보기와 커서를 평가한다.

## 2. Work Plan
- Trace xterm selection, controlled instruction editing, and Tauri native file-drop routing.
- Prepare an isolated Hub WebView2 with a disposable standard HTML text drag source and use the existing native input owner for pointer interaction.
- Check exact drafts, insertion position, submission effects, external editor delivery, and native drag feedback. Record unsupported or unverified properties independently.

## 3. Work Summary
- Ran a disposable `draggable` element in the packaged Hub renderer using the existing focus-required native probe. Its trusted `dragstart` wrote only `text/plain` and set `effectAllowed = 'copy'`. The test used the default drag image and the stock drag/drop configuration.
- The current xterm screen uses xterm-managed selection. `RunnerLogViewport` mounts the terminal, and `runnerLogViewportState` exposes clipboard copying through `getSelection()`. xterm 6.0.0 prevents browser selection on primary mouse down and draws its selection separately. Neither Hub owner starts a text drag.
- `InstructionTextarea` records edits through React `onChange`. Runner and Single Entry update their own draft state through `setDraft`, and their instruction submission shortcut is handled on Enter. Native file paths take a different route through `composerFileDrop` and `hubFileDrop` to attachment selection.
- Tauri enables the native drag/drop handler by default. The resolved Windows Wry 0.57.4 implementation replaces the WebView2 drop target and returns `DROPEFFECT_NONE` for data without file-system paths. Its file-path handling recognizes `CF_HDROP` and shell item arrays. The trusted drag evidence matched that source behavior in both composers.
- For WG5, use an explicit xterm-selection drag source and standard `text/plain` copy for outbound transfer. Retain the Tauri file target. If WG5 requires dropping inside the Hub too, validate a separate in-app draft insertion path that preserves the pointer location, controlled draft updates, history and attachment handling. The stock HTML path failed that acceptance check.
- Only this report is a task deliverable. No production or permanent test code changed.

## 4. Validation Evidence
- Windows x64 25H2 build 26200.9974, WebView2 158.0.4370.61, Tauri 2.12.2, tauri-runtime-wry 2.12.5, Wry 0.57.4 and webview2-com 0.39.1. The isolated Hub used revision `c0b16f464f37f2edd65567b093972b6bb1dc15de`, origin `http://tauri.localhost`, and DPR 1.25. The staged build, ordinary dependency graph check and ordinary library check passed.
- Runner Computer Use acquired the dedicated Hub process (PID 28772, HWND 15538694) and issued native pointer gestures. Embedded WebDriver set up the disposable source, navigated the isolated UI and read observations. The probe did not dispatch DOM drag events. Desktop control and both editors settled, and the native harness confirmed Hub exit code 0, listener release and isolated profile cleanup.
- Both actual composers rejected text. Each issued drag produced a trusted `dragstart` with `text/plain` and a trusted `dragend` with `dropEffect = 'none'`. Neither textarea observed a `drop` or `insertFromDrop`. The drafts `LEFT|RIGHT` and `RUN|TAIL` survived a tab round-trip exactly, with no attachments, duplicate text or instruction submission observed. The only captured form submission was Runner installation setup. Text insertion position and controlled-state updates on a successful drop remain unverified because the drop never reached either textarea.
- Dragging across rendered xterm text produced a visible xterm selection and zero DOM selection characters. A subsequent native drag from inside that selection to the Runner textarea changed the xterm selection without a new `dragstart`, a DOM drop or a draft edit.
- The task-owned WPF TextBox (PID 18868, HWND 213716728) received one native copy. Its OLE payload offered UnicodeText and its text value matched `alpha 한글\nsecond line` exactly, including LF. Its default drop handler performed insertion. The separate WinForms RichTextBox (PID 5672, HWND 21301280) refused the gesture and recorded no edit. The installed Notepad launcher delegates to packaged Notepad, and the existing Notepad window was user-owned, so Notepad delivery was left unverified.
- The accepted WPF target showed the Windows copy badge, and the rejected Hub area and WinForms editor showed the forbidden cursor. The outgoing OLE payload advertised `DragImageBits`, but the eligible cursor crops did not establish a readable text ghost. The default preview is therefore unverified against the visual requirement. If a readable selection preview is required, test a small text-based `setDragImage` while retaining the native cursor feedback.
- Four focused Chromium regression checks passed for simulated Tauri file and image routing, deduplication in both composers, and staging with image paste. The production file-drop source and configuration were unchanged. Physical inbound file and image transfer was not rerun, and macOS WKWebView remains unverified.
- Reproduction evidence is in `temp/native-probe/505/drag-1/` for event snapshots, external payload and cursor crops, and in `temp/native-probe/f5da50e7-8dcf-41e4-9afb-7771fcedd0b2/disposable-text-drag/evidence.json` for the native harness lifecycle.

## 5. User Verification Message
- On Windows, standard HTML text drag copied the exact probe payload into a separate WPF editor. The same gesture was rejected by both Hub composers under the existing native file-drop configuration. The copy and forbidden cursors were observed. Readable default preview, Notepad, physical file/image ingress and macOS remain unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"505","task_workload_id":"30fcec299a6547b08e18f2b1d172dd8a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
