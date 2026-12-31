# Task Report

## Task Info
- Task Number: 980
- Task Title: Independent Video Editor windows on Windows x64
- Task Title (KR): Windows x64 독립 비디오 편집기 창
- Summary: Implemented standalone launch in the existing executable. Four editors played and exported concurrently. Forced loss stopped children and the next launch reclaimed private storage. One intermittent startup error remains unexplained.
- Summary (KR): 기존 실행 파일에 독립 실행을 구현했습니다. 편집기 네 개에서 동시 재생과 내보내기를 확인했습니다. 강제 종료 시 자식 프로세스가 멈췄고 다음 실행에서 전용 저장소를 정리했습니다. 시작 중 한 번 발생한 오류의 원인은 확인하지 못했습니다.

## Purpose
Users need to open local videos in independent editor windows without starting or disturbing the Hub. The feasibility investigation demonstrated that the existing editor and installed media runtime can support concurrent processes while preserving embedded Hub editing.

## Work
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Rechecked report_978 against current startup, installation, source, queue and lifecycle owners. Updated the Video Editor specification and index.
- 프로젝트 정책 색인과 Runner 정보 조회 정책을 적용하고 978번 보고서의 시작·설치·소스·대기열·종료 경로를 현재 코드와 대조했습니다. 편집기 명세와 색인을 갱신했습니다.
- Windows x64 routes native `--video-editor <path>` before desktop_terminal setup. Each process reads the saved installation once through installation_location, without Hub lease, writes, tray, terminal pools or management shell. A separate frontend entry uses system English/Korean and light/dark preferences because private profiles cannot read Hub localStorage.
- Windows x64에서 Hub 초기화 전에 OS 인수를 구분합니다. 프로세스마다 기존 저장 경로를 한 번만 읽고 Hub 잠금·설정 쓰기·트레이·터미널·관리 화면을 생략합니다. 격리된 프로필은 Hub 저장소에 접근하지 않고 시스템 언어와 테마를 따릅니다.
- Native Launch owns the single selection. The ready main session consumes it once through Editor::open. No renderer-supplied launch path or second editor implementation. Local drive checks conservatively exclude reparse points. The shared editor autoplays only this selection and preserves dialog/drop authorization, keyed playback, inspection, edits, thumbnails and FIFO exports. Embedded mounting and retention remain in ApplicationMenu.
- 준비된 기본 창 세션만 네이티브 선택을 한 번 소비합니다. 재분석 지점은 보수적으로 거부합니다. 외부 실행 파일만 자동 재생하며 선택·드롭 권한, 재생 키, 분석, 편집, 썸네일과 순차 내보내기를 공유합니다. Hub의 지연 마운트와 작업공간 유지는 기존 소유자가 담당합니다.
- The dedicated process joins a private kill-on-close Windows job before child creation. A leased session contains WebView2 and request files. Shutdown stops admission, drains exports, releases assets and joins inspection. Cleanup waits for child exit or defers to a subsequent launch that acquires the abandoned lease. Forced loss is uncertain publication. No replay or destination cleanup.
- 전용 Windows 작업 개체가 자식 프로세스를 관리합니다. 정상 종료 시 신규 작업을 차단하고 내보내기 완료, 소스 해제, 분석 종료와 자식 종료를 기다립니다. 잠금이 풀린 전용 폴더만 정리하며 필요하면 다음 실행에서 처리합니다. 강제 종료는 취소로 간주하지 않고 결과 파일 삭제나 재시도를 하지 않습니다.

## Validation
- TypeScript/Vite built. Managed staging supplied the missing Cargo lock. Fixed a private Rust field access and rebuilt. Native video tests passed 10/10 plus all three installed-runtime cases. Chromium timed out at 46 passes, then passed 80/80 with a longer overall budget. After adding localized corrupt-file advice, four affected tests passed including a new recovery case.
- 관리형 빌드에서 Cargo 잠금 파일을 생성하고 Rust 접근 오류를 수정했습니다. 프런트엔드 빌드와 네이티브 10건 및 설치 환경 3건이 통과했습니다. Chromium은 46건 후 시간 초과되어 전체 제한을 늘려 80건 모두 통과했습니다. 손상 파일 안내 보강 후 새 복구 사례 포함 관련 4건을 다시 통과했습니다.
- Windows x64 debug executable B7B0C3EA710F5C5E with production assets, desktop-terminal/native-io, isolated data and no WebDriver issued status, playback and analyze for `한 글 #&%.mp4` via installed Runner D:/Codex/agent-workspace. One private profile, no Hub lease or listener. WM_CLOSE during analysis returned 0 with unchanged hash, no observed children or session folder.
- WebDriver 없는 Windows x64 실행 파일에서 운영용 웹 자산과 설치된 Runner로 한글·공백·특수문자 파일의 상태 확인, 재생 준비와 분석 요청을 관찰했습니다. 전용 프로필 한 개, Hub 잠금과 수신 포트 없음, 분석 중 닫기 후 종료 코드 0, 원본 해시 유지와 자식·세션 정리를 확인했습니다.
- UI observations used the same entry in a debug probe with isolated, seeded app data, PID-bound loopback WebDriver and real WebView2. MP4/M4V/MOV/MKV/WebM advanced automatically. Editor filled 1000×700, fullscreen 1536×864 then restored. Native Open and Save dialogs accepted owned selections. A trusted Windows file drag replaced the source with other.mp4, paused at readyState 4 with 12 thumbnails. X exited. Hub-only location RPC was rejected.
- 같은 시작 경로의 격리된 WebView2 프로브에서 다섯 형식의 자동 재생, 창 전체 사용, 전체 화면 복귀, 실제 열기·저장 대화상자와 X 종료를 확인했습니다. Windows 파일 드래그로 교체한 영상은 일시 정지 상태에서 썸네일 12개를 표시했습니다. Hub 전용 명령은 거부됐습니다.
- Missing/extra arguments, unsupported, missing, UNC and device paths and absent saved setup showed Korean feedback without Hub. A corrupt MP4 exposed terse error text. Added and rechecked localized replacement guidance. One valid launch showed a generic media error during compilation. Its detail was not captured and subsequent runs including three final starts succeeded. Cause and recurrence remain unresolved.
- 인수 누락·초과, 미지원·누락 파일, 네트워크·장치 경로와 설치 경로 누락 시 Hub 없이 한국어 안내를 표시했습니다. 손상 영상 교체 안내를 보강하고 재확인했습니다. 컴파일 중 정상 입력 한 건에서 일반 오류가 발생했으나 상세 진단을 확보하지 못했고 최종 3회 등 이후 실행에서는 재현되지 않았습니다.
- Editor first without a lock, then persistent Hub and transient contender. Additional editors launched with Hub running/minimized. Embedded plus three standalone players on shared and distinct clips reached 2.48/4.25/6.16/6.08 s with independent storage, overlapping inspections and segment counts 1/2/1/1 after a split. All three survived Hub exit. One forced editor exit left the others usable.
- 편집기 선실행 후 첫 Hub는 영구 인스턴스, 두 번째는 임시 인스턴스로 확인했습니다. Hub 실행·최소화 중 독립 창을 열고 네 창의 서로 다른 재생 위치·저장소·동시 분석과 한 창만 분할된 상태를 확인했습니다. Hub 선종료와 독립 창 하나의 강제 종료 후 나머지는 동작했습니다.
- Two Fast and two Exact jobs overlapped and completed. Canceling a waiting job produced no file. Two Exact jobs competed for one path. One matched its separate output and the other reported DESTINATION_EXISTS. Normal close during Exact drained in 11.29 s, exit 0, no children. Full ffmpeg -xerror decode and ffprobe passed for all seven outputs (420 or 540 frames). Fast copies and both sources matched regenerated fixture hashes. Exclusive opens succeeded afterward.
- Fast 2건과 Exact 2건이 동시에 실행되어 완료됐습니다. 대기 취소는 파일을 만들지 않았고 동일 경로 경합에서는 한 건만 게시됐습니다. Exact 중 정상 종료는 11.29초 후 완료됐습니다. 출력 7개 모두 전체 디코딩과 프레임 검사를 통과했고 원본 및 복사본의 해시와 잠금 해제를 확인했습니다.
- Killed the owned editor with Exact running and ffmpeg present. At 0.45 s no children remained. No final file appeared. Hub sought to 5.6 s. One request directory survived until the next editor started with an empty queue and reclaimed it. An idle kill briefly left one browser child, later gone. A separate transient Hub profile remained in fixture TEMP. Removed owned fixtures using Cargo clean and named paths after automatic review rejected forced cleanup.
- Exact 처리 중 강제 종료 후 0.45초에 자식이 없었고 결과 파일도 없었습니다. Hub는 탐색을 계속했습니다. 다음 편집기가 빈 대기열로 시작하며 남은 요청 폴더를 정리했습니다. 유휴 상태 강제 종료 직후 보인 브라우저 자식도 사라졌습니다. 별도로 남은 임시 Hub 프로필을 포함해 자동 검토가 강제 정리를 차단한 후 Cargo 및 지정 경로 정리로 테스트 자료를 삭제했습니다.
- Report 978 method, fresh Hub profiles, same installation, warm OS caches, 1000×700, 3 s after readiness, Tools click to dialog/enabled, 5 ms sampling, no clip, two reopens after 600 ms each. Initial pairs in ms 24.5/4237.7, 16.8/3535.7, 14.3/2011.4. Investigation repeated with status reply timing, 14.6/1836.9, 20.3/1457, 27.5/2999. Replies preceded readiness by 2–7 ms and never repeated on warm open. Median enabled 2505 vs 2425 baseline, warm 11.1 vs 12.3 ms (range 10.6–21.9). No consistent material regression.
- 978번과 같은 조건에서 새 Hub 프로필 6개를 측정했습니다. 초기 지연 편차를 조사한 결과 상태 응답 후 2~7ms 안에 활성화됐고 재열기 12회에는 상태 재요청이 없었습니다. 첫 활성화 중앙값은 기존 2425ms 대비 2505ms, 재열기는 12.3ms 대비 11.1ms로 일관된 큰 회귀는 확인되지 않았습니다.

## Findings

- Keyboard shortcuts used DOM events in unfocused test windows. Native dialogs used owned control messages. Physical key delivery, manual picker gestures and Explorer-specific drag remain unverified. The trusted drag used a Windows Forms file source. The interruption sampled active encoding, not the exact atomic publication instant. That timing cannot be guaranteed by the existing probe. Inspect the destination before a manual retry. No installer or association testing.
- 비활성 테스트 창에서 단축키는 DOM 이벤트로, 대화상자는 소유한 컨트롤 메시지로 검증했습니다. 실제 키 입력·수동 선택·탐색기 고유 드래그는 미검증이며 파일 드래그는 Windows Forms에서 수행했습니다. 인코딩 중 중단은 확인했지만 기존 프로브로 원자적 게시 순간을 지정할 수 없으므로 수동 재시도 전 대상 파일 확인이 필요합니다. 설치 프로그램과 연결 등록은 범위에서 제외했습니다.
