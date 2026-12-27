# Task Report

## Task Info
- Task Number: 915
- Task Title: WG3 generated image delivery and restoration
- Task Title (KR): WG3 생성 이미지 전송 및 복원 최적화
- Summary: Two visible cache misses finished in 799 ms versus 1,725 ms. Binary delivery cut transient memory and warm returns avoided rereads. Large reads remain limited by authenticated chunk round trips and repeated Runner file checks.
- Summary (KR): 화면에 보이는 이미지 두 장의 캐시 누락 복원 시간이 1,725 ms에서 799 ms로 단축됐다. 바이너리 전송으로 순간 메모리 사용량이 줄었고 캐시 적중 시 다시 읽지 않았다. 대용량 이미지에서는 인증된 청크 왕복과 Runner의 반복 파일 검사가 여전히 큰 비용이다.

## Purpose
- Keep Runner tab switching and image-heavy Agent responses responsive while allowing users to inspect generated images without unnecessary waiting, repeated processing or excessive transient memory consumption.

## Work
- Runner는 그대로 두고 Hub의 파이프 대기, 응답 변환과 미리보기 갱신 범위를 줄였다. 원본 접근 권한과 검증, 세션별 직렬 처리, 전체 읽기 슬롯 두 개, 256 MiB 공유 캐시를 유지했다.
- Task 904 measured three old-cache misses at 931/1770/2585 ms with text at 42 ms. Task 912 removed the eight-preview limit and its browser scroll check did not measure native throughput. Used 33d5542a with WG1 and WG2 intact as the actual baseline.
- Runner's generated image observer binds completed originals to the live connection. It resolves unique Markdown destinations within instance, generation, thread and turn. Completion receipts use image IDs. Authenticated list pages and pushed inventories provide metadata. The native window and Session own the associated control client. Hub never opens the original path.
- Each ordered read requests up to 32 KiB. Runner checks the session, opens and fingerprints the whole saved file, checks its digest, then sends a base64 slice through authenticated v1 JSON. The Windows worker was taking six passes with sleeps to consume a typical 44,231-byte reply. It now reads available data directly into the frame buffer up to the unchanged 65,536-byte limit. An image submission wakes the same worker. No faster idle polling.
- Native borrows metadata during deserialization instead of cloning the whole base64 packet. Chunk identity, order, size, final digest and PNG/GIF validation remain mandatory. Catalog replacement now stops invalidated reads between chunks. The view supplies the expected metadata to the existing Hub command. Only a full verified match returns raw Tauri bytes. ID-only callers retain the structured reply and the view still checks those replies. This avoids a second resource server, custom framing and another cache.
- RunnerImages rechecks the original resource, session and length, then creates one shared Blob from the ArrayBuffer. Independent previews reserve their space. The mounted preview and placement subscribers redraw locally. Releasing the slot wakes deferred control work without replaying the session observation callback. Kept selected-first, intersection-driven demand, URL revocation, pinning, retry and retirement. No changes to Activity timing or Markdown parsing.
- AgentRunnerHub is the sole Product at the project root. No design domain was registered for web-app-ui at 33d5542a. The independent picker, inline Agent Markdown, completion figures and enlarged viewer share this path across live and retained Runner tabs, including Direct, Task, Issue and Design Run where receipts exist. Adjacent consumers include terminal geometry, Work pages and Activity. No approved concept or cross-Product consumer was found.
- Applied the AgentRunnerHub Project policy index and runner_information_retrieval_policy.md. Updated the verified previews section in docs/implementation_specs/runner_terminals.md for the binary handoff and redraw ownership. The existing index routes to the same Hub, desktop_terminal and generated consumer tests. Runner source and protocol were read-only.

## Validation
- 격리된 Windows Tauri와 WebView2에서 실제 Runner 인증 통신으로 측정했다. 3 MB와 7.9 MB PNG의 표시 시간이 각각 10.2초에서 4.5초, 28.3초에서 12.5초로 줄었다. 캐시 용량 초과는 모의 전송으로, 퇴출 후 원본 복원은 실제 통신으로 확인했다.
- Nonactivating Windows x64 debug Tauri 2.12.2 with embedded Vite and the existing test WebDriver, disposable profiles, 1000 × 702 CSS px. Real PTY and authenticated v1 peers. The staged Task recovery fixture published controlled local saved PNGs and mixed history without external generation. Runner HEAD moved from f7f1ec3d to 47d7a487. No diff in the image implementation, local control, session controller or lifecycle between them. Final probe SHA-256 starts 53336C50F37D. Shared host, variable load, single samples and a repeat. No release-build extrapolation.
- Cold means the probe called the existing eviction method while the tab was inactive. The catalog, retained tab and live source remained. Warm means the same resources survived. Timing starts at tab click. For the two larger dropdown changes the new selection was made about 40 ms later. Text measures the first frame with readable Markdown and table innerText, which can include offscreen content. Image timing requires a loaded image with natural dimensions intersecting the viewport. These are frame observations, not physical display timing.

| Workload | Text ms before → after | First loaded in view ms | All required ms |
| --- | ---: | ---: | ---: |
| Two 512 × 320 misses, about 247,100 bytes each | 46 → 29 | 880 → 402 | 1,725 → 799 |
| Same two evicted again | 60 → 26 | 1,009 → 418 | 1,902 → 842 |
| Same two warm | 31 → 24 | 22 → 18 | 22 → 18 |
| Selected 512 × 320 miss, companion warm | 38 → 31 | 31 → 24 | 954 → 444 |
| 1536 × 1024, 3,000,456 bytes, companion warm | 27 → 29 | 20 → 21 | 10,199 → 4,475 |
| Same pair warm | 40 → 35 | 40 → 26 | 40 → 26 |
| 2048 × 1280, 7,868,068 bytes, companion warm | 30 → 29 | 20 → 21 | 28,305 → 12,464 |
| Same pair warm | 29 → 26 | 21 → 20 | 21 → 20 |

- Timers around real Runner receive, file, handler, send and flush calls showed 92 chunks spanning 8,573 → 4,051 ms for 3 MB. Flush to next request accounted for 6,744 → 2,585 ms. Total receive to handler was 78 → 41 ms, handler 1,264 → 970 ms including file access 957 → 673 ms, completion to collection 456 → 425 ms and serialization 25 → 24 ms. For two small misses the second read waited until 872 → 397 ms after selection. Native admission, pipe transfer, JSON parsing, base64 decoding and both control loops contribute to the waits. They were not individually isolated.
- Across 241 chunks the gaps fell from 18,128 to 6,772 ms (75.5 → 28.2 ms per interval). Runner handling took 4,195 → 3,646 ms including file reads 2,371 → 1,885 ms. Runner still rereads and hashes about 1,808 MiB of logical file data for this image, irrespective of OS file caching.
- Large read request to first Runner receive took about 21 → 18 ms. Last flush through native verification and WebView body delivery took 3,832 → 563 ms. Within this tail JSON body consumption took 242 ms versus 17 ms for binary. JS number array conversion took 11 ms before and was absent after. Blob construction took 4 → 3 ms. Blob to loaded frame took 36 → 40 ms including layout and decode. No separate compositor, digest, allocator or decoder trace.
- Sampled the isolated process cohort about every 75 ms from before selection through settling. CPU totals are process ms. Memory is peak growth in MiB above the starting value. Short peaks can be missed. Web excludes the GPU process. JS heap is an approximate WebView observation.

| PNG | Hub CPU | Python CPU | Web CPU | Hub private | Web private | JS heap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 MB | 2,125 → 656 | 1,359 → 1,031 | 1,702 → 890 | 83 → 29 | 39 → 2 | 26 → 1 |
| 7.9 MB | 5,187 → 1,313 | 5,749 → 4,078 | 4,079 → 1,687 | 215 → 76 | 113 → 10 | 65 → 8 |

- Large-read working set growth was 144 → 58 MiB for Hub and 89 → 6 MiB for Web. Runner private growth was about 16 MiB in both. GPU process CPU was 969 → 468 ms and private growth 1 → 0 MiB during this interval. Dedicated GPU memory was unavailable. Hub private memory returned near 12 MiB. Web and GPU memory varied across later loads and enlargement. Five encoded Blobs total about 11.1 MiB when all resident. These samples cannot establish leak freedom or a process memory ceiling.
- In a separate native run the initial scroll position exposed two images. Aligning the viewport across the inline boundary exposed all three 512 × 320 images. The selected preview loaded at 469 ms, then the inline images at 908 and 1,338 ms. Warm return loaded all at 28 ms. Native reads were three then zero. The bold text was in view at the 204/207 ms checks after positioning. This run used a retained tab and Single Entry, unlike Task 904's 12-tab history.
- Four placements in order 1, 2, 1, 2 reused two Blob URLs. Three displayed Blobs matched original lengths and SHA-256 digests. Verified dimensions, inline and independent enlargement, rejection of a mismatched expected width and successful refresh. Scrolling back restored the earlier inline image in 417 ms. The first baseline scroll targeted the wrong item while a read was pending, so no comparable scroll delta.
- The table remained readable during transfer. Switching away took about 29 ms and returning reused the in-flight read. Repeated 3 MB restoration took 10,067 → 4,065 ms. Matched two-miss geometry calls fell from eight to zero, warm zero. Large-read maximum frame gap fell from 228 to 19 ms, though one 3 MB repeat reached 90 ms. No separate Markdown parse or Activity update counters.
- Frontend build and ordinary native library check passed. The generated-image Rust filter passed 18 library and 18 overlapping control-handle checks. Two explicitly enabled authenticated Windows pipe tests passed, including allowlist, EOF and diagnostics. Reran all 18 library checks and native scenarios after fixing the first binary attempt's image_id error by comparing Hub's camelCase projection. Runner's snake_case parser remains strict.
- Chromium with simulated transport passed 44 unique checks. The 120 s suite run stopped after 32 passes and the remaining 12 passed separately. Covered short binary response and manual retry, stale replacement, sharing, pinning, ten retained previews, GIF, Activity height and anchor, and text-only operation with no image reads, observers or URLs. Pressure across 27 resources took 28 reads with one restoration (~361 ms) and left 20 resident (257,928,780 encoded bytes). Native eviction was forced, not a native 256 MiB pressure test.
- Installed missing WebDriver dependencies with npm ci and used the local offline Cargo packages. Corrected a timed-out WebDriver predicate to return a boolean. After an intermediate test build replaced the probe, restored the hash-checked executable before launch and rebuilt for final measurement. Closed the isolated runs and removed disposable fixtures and builds using Cargo clean and individual file cleanup.

## Findings
- 남은 지연은 순차 청크 왕복과 Runner의 원본 전체 재검사에 집중된다. Runner 종료 후에는 현재 권한으로 퇴출된 이미지를 복원할 수 없다.
- Kept two shared read slots and one operation per session. The native lock rejects overlap and the next offset depends on the verified reply. Leaving a view drops deferred demand. A valid active transfer can still delay a new selection because there is no per-read cancellation. No concurrency gain is claimed. Reducing repeated whole-file checks safely would need Runner support, for example a verified immutable snapshot with defined release and revocation.
- The authorized reader requires a live connection. Runner clears availability on closure or death. Any surviving Blob can only serve while retained. Restoration after termination would need Runner-authorized retained originals bound to the owner, session and verified identity with explicit retention, deletion and revocation rules. Files remaining on disk confer no such authority.
