# Task Report

## Task Info
- Task Number: 962
- Task Title: Copy and save full-resolution preview images
- Task Title (KR): 미리보기 이미지 원본 해상도 복사 및 저장
- Summary: Added localized image actions for attachments, generated images and the gallery. Verified Windows clipboard pixels and a native PNG save after rotation.
- Summary (KR): 첨부 파일, 생성 이미지, 갤러리에 이미지 전용 메뉴를 추가했습니다. 회전 후 Windows 클립보드 픽셀과 기본 저장 창을 통한 PNG 출력을 확인했습니다.

## Purpose
- Users need to reuse previewed images directly and save actual image files because the current WebView context menu offers page-level commands and attempts to save HTML.

## Work
- ImageMenu uses HubContextMenu inside the focused dialog for right-click, Shift+F10 and localized actions. ImageViewport owns geometry and rotation. The dialog owns fullscreen and focus across gallery changes. File actions require a checked local path and respect the existing associated-app restrictions, including SVG.
- Local PNG, JPEG, WebP and GIF previews retain encoded bytes. BMP, ICO and SVG attachments retain a PNG and a digest for retrieving the unchanged original at save time. Converted-only previews save as PNG. Generated and retained gallery PNG/GIF resources supply encoded Blobs without path inference or new caches.
- WG3 can reuse copyPixels and saveEncoded in src/hub/imageOutput.ts. Full-image copy and rotated export use decoded pixels and quarter turns only. Animated images yield a still for these operations. src-tauri/src/image_output.rs uses the existing clipboard and dialog plugins, protects the source and writes through a destination-adjacent temporary file.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No Runner request change. Updated docs/implementation_specs/runner_terminals.md and IMPLEMENTATION_SPEC_INDEX.md for the shared output contract and verified owner links.
- 첨부 파일의 원본 경로와 변환 정보를 유지하고 생성 이미지와 갤러리의 기존 Blob을 재사용했습니다. 확대와 이동을 제외한 회전만 출력에 적용하며 WG3에서 픽셀 복사와 인코딩된 파일 저장을 재사용할 수 있습니다.

## Validation
- Windows WebView2 with a staged attachment suppressed the page menu on a scripted margin context event. Copy Image delivered a 2×3 system PNG from a zoomed, clockwise-rotated 3×2 image. Readback matched every pixel including red at alpha 128 and opaque blue. A scripted Hub paste event using the clipboard PNG produced a thumbnail. Physical Ctrl+V was not exercised.
- In a separate owned Hub, physical Ctrl+S opened the native Windows picker. The selected temporary file decoded as a 2×3 PNG with identical expected RGBA, not the reported HTML. The source remained byte-identical and the preview stayed open. Both native cases passed and desktop control was released. Initial simulated drop timed out, so the cases used existing fixture staging.
- TypeScript/Vite and native compilation passed after fixing intermediate prop wiring and a missing Manager import. Four focused local_preview Rust tests passed, including unchanged BMP output, source overwrite rejection and missing-original PNG fallback. The PowerShell pipeline returned 1 with warnings despite Cargo reporting four passes. Subsequent native probes exited successfully.
- Focused Chromium checks in tests/e2e/preview-views.mjs, composer-attachments.spec.mjs, runner-gallery.spec.mjs, generated-consumer.spec.mjs and work-pages.spec.mjs covered file commands, right-click, Shift+F10, Escape, outside dismissal, copy failure, cancellation-equivalent return, original bytes, rotated RGBA and PNG, gesture controls, fullscreen, navigation and text editing. Fixed lost keyboard focus after dismissal and gallery replacement. Corrected a fixture dimension assumption using the selected image. Affected reruns passed. Reviewed the fullscreen menu capture and checked UTF-8, LF, Korean comments and localized strings.
- Native picker cancellation, launching associated apps and Explorer selection were not directly observed. Browser fixtures checked command dispatch and cancellation behavior without opening external applications. Generated and gallery checks used simulated transport. macOS was unavailable on this host.
- Windows에서 확대 및 회전한 이미지의 클립보드 PNG와 기본 저장 창으로 만든 파일의 픽셀, 투명도, 원본 보존을 확인했습니다. 브라우저와 Rust 집중 검사를 통과했습니다. 실제 저장 취소, 외부 앱 실행, 탐색기 선택, 물리적 붙여넣기 및 macOS 동작은 확인하지 못했습니다.
