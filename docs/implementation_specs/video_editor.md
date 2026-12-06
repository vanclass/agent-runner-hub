# Video Editor

## Entry and ownership

Tools > Video Editor is available from both application menu layouts. The dialog uses Hub styling and the English and Korean catalogs. Closing it returns focus to the application-menu trigger. The editor owns one transient source and timeline. File selection and keyboard input remain within the dialog. Media operations run independently of Runner tabs, the standby pool, and Runner input and attachment handling.

## Playback and source coordinates

On Windows x64, the native file chooser admits a single video. The main WebView loads it with HTML5 Video over a Tauri asset URL. The editor's handler serves bounded byte ranges from the selected file handle. The URL uses a per-selection key, and the handler resolves that key only against the current selection. Source replacement and closure revoke the URL and release the handle. The built-in global filesystem asset scope stays disabled, including for unrelated file drops and dialogs.

Runner probe supplies the source SHA-256, container timing, and absolute video presentation interval. The initial WebView2 clock and the difference between container and video origins establish the playback offset. This accounts for files whose first audio sample precedes the first video frame. Retained segments use seconds relative to the video interval. The playhead, seek slider, and duration use the joined sequence. The editor skips gaps by seeking the same video element. When saving, the native bridge translates each retained range to absolute source presentation timestamps and preserves the authoritative end bound.

## Export and settlement

The editor resolves the Hub's configured Runner installation. Each status, authorized install, probe, or edit uses that installation's managed Python to run `src/runner/media/hub_service.py` with `-I -B --request … --response …`. The one-shot version 1 exchange uses fresh files in an editor-owned temporary directory. Installation requires the user to select Download and install media tools.

Save as MP4 uses the native destination chooser. The bridge sends the source SHA-256 and every retained range in one edit request. Runner owns encoding, result verification, no-replace publication, and operation release. The dialog shows a confirmed destination, structured operation and cleanup problems, and any response-delivery diagnostic. An unconfirmed response advises the user to check the selected destination before retrying. A reported publication survives a cleanup or response-delivery problem.

Native operations run off the UI thread. Closure lets an active operation settle and retains an export result for review. The native bridge joins active work before Hub exit releases the editor. The service adapter removes its request and response directory after the child settles.

## Implementation and evidence

- [Renderer and timeline](../../src/hub/videoEditor/VideoEditor.tsx), [media playback and editing](../../src/hub/videoEditor/EditedVideo.tsx), and [native lifecycle and asset protocol](../../src-tauri/src/video_editor/mod.rs).
- [Runner service adapter](../../src-tauri/src/video_editor/service.rs) and [Windows native contract tests](../../src-tauri/src/video_editor/tests.rs).
- [Chromium renderer tests](../../tests/e2e/video-editor.spec.mjs) simulate the media bridge and playback events to exercise menu navigation, editing, install authorization and result presentation.
- [Windows WebView2 acceptance](../../tests/native/webdriver/video-editor.mjs) uses the owned native Hub fixture, an installed Runner with media tools, a video with non-zero source timestamps and a dedicated native chooser controller.
- The `video-editor-during-runner-command` native probe opens and closes the editor while a separate Runner command is awaiting input in the same isolated Hub. It checks that the command retains its original identity and state.
- The Windows x64 `video-editor-during-provider-work` native probe uses the installed Runner, its saved Direct Root, and an authoritative `session_config.inspect` receipt to submit one authenticated Provider DirectRun. It requires the same admitted execution to be active before opening the editor, after native media status reaches ready, and after normal closure. It checks that the editor adds no Runner tabs, sessions, or submissions, then verifies successful settlement and execution release for the original request. Missing prerequisites or work that finishes too early leave concurrent acceptance unverified.
