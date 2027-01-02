# Task Report

## Task Info
- Task Number: 1034
- Task Title: Resolve Agent Markdown references from Runner execution context
- Task Title (KR): Runner 실행 경로에 따른 Agent Markdown 상대 참조 처리
- Summary: Relative links and images use Runner locations across live, retained and restored messages. Unresolved references keep the original path available for copying.
- Summary (KR): 실시간·보관·복원 메시지의 상대 링크와 이미지에 Runner가 제공한 경로를 적용했다. 근거가 없으면 원래 경로를 복사할 수 있다.

## Purpose
Agent-authored relative Markdown references currently display a missing-base-directory notice and offer only path copying.
Users need relative references such as reports/report_1008.md to provide the same applicable preview, opening and file-management capabilities as absolute references.
Runner now supplies optional execution-associated reference context through its existing live presentation and completed-history contracts.
Existing Markdown rendering, image handling and Runner tab performance improvements must be preserved.

## Work
- Verified Runner 86c282f3f127f80ffd74d791393eca126a515611, report_7740 and Local Control reads under the Hub Runner information retrieval policy. Updated the [existing interaction specification](../docs/implementation_specs/runner_terminals.md#agent-markdown-references) and index. Runner source is unchanged.
- Hub의 Runner 정보 조회 정책에 따라 기준 리비전, 보고서 7740, Local Control 구현을 대조하고 기존 명세와 색인을 갱신했다. Runner 소스는 그대로 유지했다.
- Each reader requests reference_context_version 1 only for its own v1 capability. History keeps the same option, API version and selector through a cursor chain. Live offset-zero Agent events pass through contiguous fragment, execution, turn, content and committed PTY checks. History joins Markdown by page and record sequence, checking repeated context. Conflicts drop the association and preserve text.
- 두 읽기 경로가 각각 버전 1을 협상한다. 기록 조회는 커서 전체에서 옵션·API 버전·페이지를 유지한다. 실시간 첫 조각은 기존 조립·실행·턴·콘텐츠·PTY 확정 검사를 거치며 기록은 페이지와 Markdown 레코드 순번으로 연결한다. 충돌하면 본문만 유지한다.
- Retained messages carry their origin. Restoration reads the saved page through the existing history reader. Task and Issue settlement retire temporary live origins. A matching Task publication can refresh stale history through the same serialized reader. Direct keeps its original path. Published paths refuse parent segments.
- 보관 메시지는 원래 기준 경로를 유지하고 복원 시 저장한 페이지로 기록을 읽는다. Task·Issue 종료 시 임시 실행 연결을 해제하고 Task 게시가 확인되면 같은 순차 조회 경로로 오래된 기록을 갱신한다. Direct 경로는 고정하고 게시 경로에는 상위 이동을 적용하지 않는다.
- Reused Markdown parsing, lazy images, previews and original-file commands. Guarded cache entries follow the message lifetime. Native access checks decimal device, file ID and birth ns for execution and published directories. Zero birth skips only time. Ordinary files remain mutable and authenticated images take priority.
- 기존 파서·지연 이미지·미리보기·원본 메뉴를 재사용하고 검증 대상 캐시를 메시지별로 분리했다. 실행·게시 폴더는 접근 시 장치·파일 ID·생성 나노초 문자열을 비교한다. 생성 시각 0은 시간 비교만 생략한다. 파일 수정과 인증 이미지 우선 처리를 유지했다.

## Validation
- The exact link `[Task report](reports/report_1008.md)` was exercised with the real project report in controlled messages. Current Runner Python live and history producers returned distinct sequences 1 and 4. Hub resolved both to report 1008. The original historical message was unavailable.
- 실제 보고서 1008과 동일한 링크를 사용해 통제된 메시지로 재현했다. Runner 실시간 순번 1과 기록 순번 4가 각각 같은 보고서로 연결됐다. 당시 메시지 자체는 확인하지 못했다.
- Windows x64 native tests passed 3/3. Python 3.12 stat matched Rust FILE_ID_INFO full volume serial, little-endian 128-bit ID and creation time converted from Windows ticks to Unix ns. Content edits and zero birth passed. Wrong birth, removal and replacement failed safely. Unix dev/ino and birth handling were not run here.
- Windows 네이티브 3건 통과. Python과 Rust의 장치·128비트 파일 ID·생성 시각이 일치했다. 내용 변경과 생성 시각 0은 허용했고 시각 불일치·삭제·폴더 교체는 거부했다. Unix 실행은 미확인이다.
- Build and final type check passed. Focused Chromium tests passed 22/22 in 44.5 s after fixing fixture menu dismissal and incomplete publication data. Covered fragments, cursor continuation, restored and retained pages, publication, two roots, missing and ambiguous paths, older peers, Korean names, parent traversal, ZIP, file and folder commands, copying, generated images and external links.
- 빌드·최종 타입 검사 통과. 모의 메뉴 닫기와 게시 응답 누락을 보완한 뒤 Chromium 22건 모두 통과했다. 분할 메시지·커서·복원·보관·게시·두 실행 경로·누락·충돌·구버전·한글·상위 경로·ZIP·메뉴·복사·생성 이미지·외부 링크를 확인했다.
- No text-link filesystem calls on render or tab switch. One visible inline image read. Existing viewport, warm Markdown reuse, eviction and gap tests passed. Context travels on existing reads with no per-message requests. UTF-8 LF, Korean comments and 21 specification paths checked.
- 렌더링·탭 전환 중 텍스트 링크의 파일 조회는 0건, 표시된 인라인 이미지 읽기는 1건이었다. 화면 범위·Markdown 재사용·캐시 퇴출·스트림 공백 검사를 통과했다. 메시지별 통신 추가 없이 기존 응답을 이용한다. UTF-8 LF·한글 주석·명세 경로 21건을 확인했다.
- Windows Hub mixed-resize passed with an isolated Runner producer and synthetic Agent input. The [native result](../temp/native-probe/9ef758a2-2f2d-40bf-b8d9-0fefdaf3020a/mixed-resize/evidence.json) records relativeReport 1008, absolute previews and generated images. The first probe wrapper dropped the origin. After forwarding it, a subsequent wait assumed automatic navigation. Diagnostics showed Task 8 received with Task 7 still selected after scrolling. The probe now selects the new page when necessary and verifies both pages.
- 격리한 Runner와 실제 Windows Hub의 mixed-resize 검사가 통과했다. 모의 입력으로 상대 보고서 1008·절대 경로 미리보기·생성 이미지를 확인했다. 검사 도구의 경로 누락을 고쳤고, 스크롤 후 8번을 수신해도 7번이 선택된 경우 화면 버튼으로 이동해 양쪽 페이지를 검증했다.

### Rendered evidence / 화면 자료

Korean dark theme in Chromium with simulated IPC. The focused MD view shows report 1008. The three file command groups and two folder commands retain their icons and spacing. The fallback keeps the relative spelling. These local test artifacts can be regenerated using `npm run test:e2e -- work-pages.spec.mjs -g "relative Agent report"`.

한국어 다크 테마의 Chromium 모의 화면이다. 보고서 제목, 파일 메뉴 세 그룹과 폴더 명령 두 개의 아이콘·간격, 기준 폴더가 없을 때 표시되는 원래 경로를 확인했다. 아래 이미지는 테스트 체크아웃에만 보관된다.

- [Link and inline image / 링크와 인라인 이미지](../test-results/web-app/6391e82c-ba24-4e62-84a3-e298eef6cc61/results/work-pages-relative-Agent--19e6d-image-use-their-live-origin-chromium/relative-image.png)
- [Opened preview / 보고서 미리보기](../test-results/web-app/6391e82c-ba24-4e62-84a3-e298eef6cc61/results/work-pages-relative-Agent--19e6d-image-use-their-live-origin-chromium/relative-preview.png)
- [File menu / 파일 메뉴](../test-results/web-app/6391e82c-ba24-4e62-84a3-e298eef6cc61/results/work-pages-relative-Agent--19e6d-image-use-their-live-origin-chromium/relative-file.png)
- [Directory menu / 폴더 메뉴](../test-results/web-app/6391e82c-ba24-4e62-84a3-e298eef6cc61/results/work-pages-relative-Agent--19e6d-image-use-their-live-origin-chromium/relative-folder.png)
- [No base / 기준 폴더 없음](../test-results/web-app/6391e82c-ba24-4e62-84a3-e298eef6cc61/results/work-pages-relative-Agent--19e6d-image-use-their-live-origin-chromium/relative-fallback.png)

## Findings

- History needs a Runner-supplied location for the exact Markdown record. Older, conflicting or retired records without a replacement retain copy-only fallback. Publication and restoration were exercised with controlled fixtures. No authenticated session or real publication was initiated.
- 기록의 해당 Markdown 레코드에 Runner가 경로를 제공해야 한다. 이전 버전·충돌·만료로 대체 경로가 없으면 원래 경로 복사만 지원한다. 게시·복원은 모의 자료로 검증했고 인증 세션이나 실제 게시를 시작하지 않았다.
