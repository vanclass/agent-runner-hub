# Video Editor

## Entry and ownership

Tools > Video Editor is available from both application menu layouts. The dialog uses Hub styling and the English and Korean catalogs. Closing it returns focus to the application-menu trigger. The editor owns one transient source and timeline. Keyboard input remains within the dialog. Media operations run independently of Runner tabs, the standby pool, and Runner input and attachment handling.

The shared Hub native drop router gives the active editor exclusive ownership. The preview, timeline, toolbar and other visible editor surfaces accept drops in windowed and borderless fullscreen modes. Drops on the backdrop are ignored. A ready empty editor displays the supported extensions alongside the drop hint, and Open video remains available. Available file count and type metadata provide tentative Windows hover feedback. Final admission uses the delivered path and native source inspection. Eligible drags highlight the editor without changing its layout. Leave, cancellation, drop, closure and loss of eligibility clear the highlight. Rejected drops show localized feedback.

## Playback and source coordinates

On Windows x64, Open video and a drop of one supported local video converge on the same source inspection and replacement path. The native editor admits a dropped path only when it matches the single path attested from a WebView2 file object for the active editor session. The native producer records this selection before replying to the main WebView. Admission is single-use. Successful inspection replaces the current source and resets the timeline and playback. Rejected input and failed inspection preserve the current source and timeline.

The main WebView loads the video with HTML5 Video over a Tauri asset URL. The editor's handler serves bounded byte ranges from the selected file handle. The URL uses a per-selection key, and the handler resolves that key only against the current selection. Source replacement and closure revoke the URL and release the handle. The built-in global filesystem asset scope stays disabled, including for unrelated file drops and dialogs.

Runner probe supplies source SHA-256, container timing, the absolute video presentation interval, decoded video frame timestamps and Fast capabilities. Hub retains this response for the selected asset key. The initial WebView2 clock and the container origin establish the offset from source PTS, including when audio starts before video. The timeline owns one ordered set of retained segments in absolute source PTS and one selection of segment starts. The playhead, ruler, seek slider and edited duration use the joined sequence. Playback skips gaps by seeking the same video element.

Fast split markers and edits use the nearest eligible interior Runner boundary. Exact cuts and paused frame stepping use decoded frame PTS, including uneven frame intervals. Fast projection coalesces adjacent ranges at Runner's timestamp precision, snaps retained edges inward and checks video decode order across joins. A pending adjustment displays the retained source intervals, duration and split count before applying. Invalid Fast edits leave the timeline available for Exact. Selection supports single click, Ctrl toggle, Shift span and pointer drag. Merge removes boundaries only between selected source-contiguous segments. Delete removes all selected segments together.

The timeline renders a width-bounded set of thumbnails using a separate decoder and a cache tied to the selected source. Thumbnail work yields while the main video is playing. Transport controls and the localized keyboard list cover edited-sequence seeking, segment jumps, paused frame navigation, speed, volume and muting. Preview speed and volume stay on the HTML5 player.

F and the transport fullscreen button toggle Tauri's Windows borderless window mode for the same editor. The fullscreen presentation hides the dialog title, source header and upper close button, while keeping the preview, transport, full-width timeline and toolbar. F or Escape restores the saved window presentation. The player and timeline remain mounted through both transitions.

## Export and settlement

The editor resolves the Hub's configured Runner installation. Each status, authorized install, probe, or edit uses that installation's managed Python to run `src/runner/media/hub_service.py` with `-I -B --request … --response …`. The one-shot version 1 exchange uses fresh files in an editor-owned temporary directory. Installation requires the user to select Download and install media tools.

Save uses the selected extension for the native chooser and version 1 edit request. Fast defaults to the original extension when available. The format selector distinguishes unchanged byte copy from editable stream copy and filters out byte-copy-only options after a trim. Exact encodes MP4. The bridge sends explicit mode and format, the source SHA-256 and the joined absolute source ranges. Runner owns encoding or copy, result verification, no-replace publication, and operation release.

The export result displays the published destination and effective video ranges and duration. For trimmed AAC, the result also displays Runner's effective source and output audio packet spans. Audio selection uses the AAC sample clock and can differ from the displayed video cut. The dialog shows structured operation, cleanup and response-delivery issues. An unconfirmed response advises the user to check the selected destination before retrying. A reported publication survives a cleanup or response-delivery problem.

Native operations run off the UI thread. Closure lets an active operation settle and retains an export result for review. The native bridge joins active work before Hub exit releases the editor. The service adapter removes its request and response directory after the child settles.

## Implementation and evidence

- [Editor lifecycle](../../src/hub/videoEditor/VideoEditor.tsx), [timeline model](../../src/hub/videoEditor/timeline.ts), [timeline presentation](../../src/hub/videoEditor/TimelineView.tsx), [playback](../../src/hub/videoEditor/player.tsx), and [native window and asset protocol](../../src-tauri/src/video_editor/mod.rs).
- [Runner service adapter](../../src-tauri/src/video_editor/service.rs) and [Windows native contract tests](../../src-tauri/src/video_editor/tests.rs).
- [Chromium renderer tests](../../tests/e2e/video-editor.spec.mjs) simulate the media bridge and playback events to exercise menu navigation, editing, install authorization and result presentation.
- [Windows WebView2 acceptance](../../tests/native/webdriver/video-editor.mjs) uses the owned native Hub fixture, an installed Runner with media tools, an H.264/AAC fixture with distinct video and audio boundaries, and a dedicated native chooser controller.
- The separate `videoEditorFrameNavigation` case uses the same native fixture and chooser with a local variable-frame-rate video whose source timestamps begin above zero. Supply the installed Runner's probe result for that file. The case sends comma and period key events through the editor and compares WebView2's presented-frame timestamps with Runner's `video_frame_pts` across unequal intervals, a deleted middle range, and both sequence boundaries.
- The `video-editor-during-runner-command` native probe opens and closes the editor while a separate Runner command is awaiting input in the same isolated Hub. It checks that the command retains its original identity and state.
- The Windows x64 `video-editor-during-provider-work` native probe uses the installed Runner, its saved Direct Root, and an authoritative `session_config.inspect` receipt to submit one authenticated Provider DirectRun. It requires the same admitted execution to be active before opening the editor, after native media status reaches ready, and after normal closure. It checks that the editor adds no Runner tabs, sessions, or submissions, then verifies successful settlement and execution release for the original request. Missing prerequisites or work that finishes too early leave concurrent acceptance unverified.
