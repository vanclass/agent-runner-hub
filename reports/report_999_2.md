# Task Report

## Task Info
- Task Number: 999
- Task Title: Keep the original size with converted Agent image previews
- Task Title (KR): 원본 파일 정보와 공용 파일 작업 연결
- Summary: BMP, ICO and SVG previews retain the acquired file size after replacement. Windows desktop verification remains incomplete.
- Summary (KR): BMP, ICO, SVG 미리보기에서 파일이 교체되어도 처음 읽은 원본 크기를 유지합니다. Windows 데스크톱 동작은 일부 검증하지 못했습니다.

## Purpose
생성 이미지에 해상도와 형식이 보여도 이름과 경로가 빠지면 사용자는 어떤 파일을 복사하거나 저장할지 확인하기 어렵다. 로컬 첨부와 갤러리에서 확인한 원본을 정보 표시와 파일 작업의 기준으로 삼아, 이후 뷰어와 메시지 링크에서도 같은 파일을 일관되게 다룰 수 있게 한다.

## Work
- The retained converted-reference-size finding showed that a first lookup by path could assign a replacement file’s size to an older image. In src-tauri/src/agent_reference_image.rs the opened file now supplies the verified length alongside the revision for rasterized previews. The existing 16 MiB input limit fits the four-byte length.
- In src/hub/agentReferenceImages.ts the renderer separates this metadata from the PNG Blob and keeps the size in the existing LocalPreview. This avoids a second lookup and works even without a revision. Ordinary image responses, warm revision hits, cache eviction and scheduling stay unchanged. Attachments already carry original_size and generated images retain their verified metadata.
- The AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md informed reuse of the acquisition result. The existing docs/implementation_specs/runner_terminals.md now describes the handoff. IMPLEMENTATION_SPEC_INDEX.md still routes to both owners and the same focused checks. The shared menu and its optional information callback remain available to later groups. No viewer layout, link wiring or publication changes were made.

## Validation
- Three Windows Rust local_preview tests passed offline with desktop-terminal and native-io. src-tauri/src/local_preview_tests.rs compared BMP, ICO and SVG previews with decoded PNG output, checked original lengths and exercised empty warm responses. Cargo was initially off PATH and the checkout had no lockfile. Used installed Cargo with offline resolution and removed its generated lockfile. The existing unused image_read warning remains.
- Three Chromium work-pages.spec.mjs cases passed with simulated Tauri transport. The new case opened a cold SVG, changed the fixture from 1536 to 4096 bytes before first details, observed 1.5 KiB and the exact original byte count without inspection, then checked disabled file copy and retained size after menu inspection failed. Ordinary reference opening and cache pressure with eviction and reacquisition also passed. npm run build passed with a large-chunk warning. Git diff checks and UTF-8, LF and unchanged non-ASCII line checks passed.
- Reused generation 1 native-evidence.json and preview-evidence.json for unaffected gallery, history, attachment, selection, text and native action paths. Only the converted Agent response changed. The existing localization check failed with 61 diagnostics versus 63 on baseline, with no new diagnostics per catalog-and-source.json. This repair changes no keys or labels.
- Desktop acceptance remains blocked for local and registered files. The prior test read the Windows file list and invoked Shell copy separately. Writer and cancellation checks did not use the native picker. The Explorer fixture tracks window handles and cannot prove dedicated process ownership. An isolated Windows run must still observe selection with preview open, actual paste and byte comparison, associated opening, and Save As confirmation and cancellation.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-210","work_group_id":"WG1","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
