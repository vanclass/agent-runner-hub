# Task Report

## Task Info
- Task Number: 999
- Task Title: Original file details and actions for Hub previews
- Task Title (KR): 원본 파일 정보와 공용 파일 작업 연결
- Summary: Image previews now show verified original details and share file actions. Windows desktop verification remains incomplete.
- Summary (KR): 이미지 미리보기에 확인된 원본 정보와 공용 파일 작업을 연결했습니다. Windows 데스크톱 동작은 일부 검증이 남았습니다.

## Purpose
생성 이미지에 해상도와 형식이 보여도 이름과 경로가 빠지면 사용자는 어떤 파일을 복사하거나 저장할지 확인하기 어렵다. 로컬 첨부와 갤러리에서 확인한 원본을 정보 표시와 파일 작업의 기준으로 삼아, 이후 뷰어와 메시지 링크에서도 같은 파일을 일관되게 다룰 수 있게 한다.

## Work
- The approved diagnosis traced missing generated names to the dialog and gallery passing only display data. I kept Runner registration and the authenticated locate, inventory, retained page, execution, byte and format checks. Verified reads now carry the path on the same resource through runnerImages.ts. Binary reads separate the path after the registered length. Chunk-only results remain pathless. Retained actions use the current connection with the producing page and execution. No path is inferred from a label, Blob or Runner directory.
- I chose the existing demand queue and keyed viewport over a second lookup scheduler or persisted path cache. This preserves acquisition ordering and memory limits. OriginalFile.tsx shares a metadata request for missing size or command support within that item. Action-time checks protect against a changed file or expired registration. A failed action leaves known information and independent text and pixel operations intact. The AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md informed reuse of the authenticated observation.
- LocalPreviews retains the path across ready categories. AgentReferenceView and Composer attachments keep their existing acquisition paths. ImageMenu delegates the three original-file groups to useOriginalFile. The preview passes a panel callback and renders OriginalDetails. WG4 can use the same groups without that callback for the five link actions, keeping link changes in the Agent reference UI. WG2 owns shell layout and WG3 owns the remaining viewer wiring. Selection, shortcuts, rotation and image output stay with the viewer.
- The native original_file command shares local_reference checks and the document allowlist. On Windows it uses strict Shell selection and a file-list clipboard. Save As stages a byte copy beside the chosen destination. Cancellation returns without a success notice. The old image_source dispatch was removed. Pixel and transformed output still use image_output.
- I updated the existing focused attachment and verified generated-image sections of docs/implementation_specs/runner_terminals.md and the IMPLEMENTATION_SPEC_INDEX.md route for OriginalFile.tsx, original_file.rs and desktop_folder.rs. The former pathless description no longer applied.

## Validation
- npm run build passed with a chunk-size warning. The checkout-local Chromium fixture passed 18 initial and 27 expanded checks. The final five affected checks passed after preserving known size on file loss. See preview-views.mjs, runner-gallery.spec.mjs, work-pages.spec.mjs and generated-consumer.spec.mjs under tests/e2e. The last cold thumbnail took 143 ms in the fixture. No speedup is claimed.
- I inspected the gallery capture showing 30.image, the Korean path, 1.4 KiB, PNG and rotated dimensions. Tests covered late lookup after navigation, restored file-backed history, no path for chunk-only output, exact-byte tooltip, name and path copies, cancellation feedback, loss, crop, rotation, selected text and cache recovery. The transport was simulated. The size retention change leaves the earlier pixel, text and cache checks applicable.
- Windows Cargo tests with desktop-terminal and native-io passed 26 focused checks. The separate isolated_file_clipboard test passed after the initial guard refused extra clipboard formats and a private station could not be created. I used the existing supported-format snapshot approach, restored the clipboard under its lock, and verified the file-list path and byte-identical Shell copy in another folder. Native tests also checked unchanged Save As bytes, cancellation without output, same-source protection, changed and deleted files, live and retained receipts, wrong targets and chunk fallback.
- Native desktop acceptance remains incomplete. Shell.Application already had five views. The existing toast probe identifies windows by HWND and cannot prove a dedicated Explorer process. I did not control shared windows. Visible selection with the preview still open, the associated app launch, Explorer paste gesture and native picker confirmation and cancellation remain unverified. The Shell copy and writer tests establish narrower results. Independent Review should retain this gap pending an isolated Windows desktop run.
- npm run test:i18n failed. Comparing the same catalog checker against the original Hub sources found 63 baseline diagnostics and 61 current ones, all present at baseline. The removed keys were imageMenu.open and imageMenu.reveal. No new catalog errors remain.
- git diff --check, specification route checks, UTF-8 and LF checks passed. Korean comments were preserved. A context mismatch left LocalPreviewViewer untouched. The existing metadata prop supplies the Agent image revision. The Candidate remains unpublished for Runner and independent Review.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-210","work_group_id":"WG1","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
