# Task Report

## Task Info
- Task Number: 954
- Task Title: Windows acceptance of the generated-image gallery
- Task Title (KR): Windows 생성 이미지 갤러리 검증
- Summary: The native restart case passed with 18 distinct generated outputs across two work pages. Neither reported symptom reproduced. Only tests changed.
- Summary (KR): Windows 앱 재시작 후 두 작업 페이지의 생성 이미지 18개를 확인했습니다. 두 증상 모두 재현되지 않아 테스트만 변경했습니다.

## Purpose
- The gallery implementation passed rendered Chromium checks with simulated Runner data, but the originally reported persistent preview and missing inline-image symptoms still require representative verification through the supported desktop application.

## Work
- Extended only the Windows `runner-image-history` case in `tests/native/webdriver/page-history.mjs`, `history-gallery.mjs` and `page_history_fixture.py`. Preserved live/restart transcript, placement, binary and warm-read assertions. Added 16 distinct inline PNGs on earlier work and compared tiles against IDs from Runner registration.
- AgentRunnerHub PROJECT_POLICY_INDEX.md checked. No retrieval/request change triggered its policy. No specification impact under docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md. The native_automation.md case and runner_terminals.md gallery contracts, RunnerGallery.tsx and runnerImageCollection.ts remain unchanged.
- 기존 복원 및 전송 검사를 유지하고 이전 작업에 인라인 PNG 16개를 추가해 Runner 등록 ID와 대조했습니다. 제품 코드와 사양은 변경하지 않았습니다.

## Validation
- PASS on Windows x64 Tauri/WebView2, isolated profile and nonactivating window. Ran `npm.cmd run test:native:probe -- --case runner-image-history --producer-source D:/Codex/agent-workspace` with installed Cargo on PATH after npm ci. Baseline passed. Final invocation 71eadbb1-1023-4120-8cbf-b15cc78c5d90 passed with no skips, including frontend and native builds, ordinary library check and teardown.
- Controlled Direct Run producer from local Runner c6a7855267a1 supplied scripted completion events and saved PNGs through the generated-image observer, registration proofs, journal and authenticated history after restart. Retained inventory and binary reads used the fixture history store. Two latest generated IDs used runner_image_read (including 7,866,863 bytes), with no repeat warm read. Ordinary Markdown used agent_reference_image and stayed out of All. No model generation, paid Turn or extra account.
- Pages 2 and 3 each showed the 18-count button beside the enabled bookmark. No legacy panel. The log filled 724 × 474 CSS pixels of available terminal space on both. All matched 18 unique output IDs exactly once, including the latest inline image and all 16 earlier inline placements. Page labels and 3P filtering matched the originating work.
- The retained viewer decoded the last 3P image. Wheel scale reached 1.56831 and pointer translation reached (20, 30). Previous/next changed the decoded image and index 16 → 15 → 16. Escape returned focus to the tile at 222.4 px grid scroll with 3P selected. Backdrop returned focus to the gallery button. WebDriver used in-WebView DOM events, including Escape key events plus explicit dialog cancel for the browser default. Physical OS input and trusted pointer capture were outside this probe. Reused prior Chromium coverage for other permutations.
- Page context menu deletion reduced All to the two latest IDs. All 16 removed-page files were byte-identical. Selected work and reading position held. On stable content the raw offset held exactly. On 3P the visible inline anchor stayed at y=298 while preceding figures shrank by 8 px on open and 64 px cumulatively by close. Scroll offset compensated exactly.
- Earlier attempts caught the default-disabled bookmark, one startup still connecting at 90 s, a raw-offset assertion during image reflow and one earlier-page placement timeout after an extra gallery open. Enabled the bookmark via settings, used 120 s startup and 90 s cold history bounds, measured the anchor and preceding layout, and checked stable scrolling on remaining work. The transient timeout causes were not established. No reproducible product defect.
- Windows 격리 앱 재시작 후 두 페이지에서 고정 패널과 빈 공간이 없었고, 일반 Markdown 사진을 제외한 생성 이미지 18개가 한 번씩 표시됐습니다. 필터, 확대·이동, 이전·다음, 닫기, 초점과 읽기 위치 복귀를 확인했습니다. 페이지 삭제 후 원본 16개가 보존됐습니다. 실제 모델 생성이나 물리 입력 없이 제어된 Runner 출력과 WebView 내부 이벤트를 사용했습니다.
