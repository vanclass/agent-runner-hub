# Task Report

## Task Info
- Task Number: 982
- Task Title: Windows Video Editor integration and Explorer readiness
- Task Title (KR): Windows 동영상 편집기 통합 및 탐색기 연동 검증
- Summary: All 15 direct launches played and concurrent exports preserved both sources. Live Explorer routing remains unverified. Forced exit left Runner staging files.
- Summary (KR): 직접 실행 15건 모두 재생됐고 동시 내보내기 후 원본 두 개가 유지됐다. 실제 탐색기 연결은 미검증이며 강제 종료 후 Runner 임시 파일이 남았다.

## Purpose
Users need reliable Windows Explorer video activation and independent concurrent editing through the existing portable Hub executable. Standalone execution and registration are implemented, but the actual Windows association experience and several production integration boundaries remain unverified.

## Work
- Reconciled reports 978, 980 and 981 with src-tauri/src/lib.rs, video_editor/{standalone,mod,associations,service}.rs, hub_instance, the shared React editor and focused tests. One executable still branches before Hub setup. Standalone reads the saved location, consumes one native selection and owns a job and leased profile. Hub alone owns persistence and explicit registration.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No Runner request or retrieval change triggered its leaf. No Hub defect was established that justified a code or specification change. Used temporary process, argument, readiness, source, decoder, playback and child observations. No persistent instrumentation.
- No authorized disposable Windows user or guest was available. Live registration and normal shell acceptance remain open. Editor recovery and Runner media staging had different outcomes after forced loss.
- 978·980·981 보고서를 현재 시작 경로, 설치 위치, 파일 연결, 편집기 및 테스트와 대조했다. 단일 실행 파일에서 Hub 초기화 전에 분기하며 독립 창은 저장된 위치와 한 번의 선택을 사용한다. 설정 저장과 명시적 등록은 Hub가 담당한다.
- Hub 수정 근거가 없어 코드와 명세를 유지했다. 실행 단계별 관찰은 임시로만 수행했다. 격리된 Windows 사용자 환경이 없어 실제 연결 검증은 남아 있으며 강제 종료 후 편집기와 Runner의 정리 결과가 달랐다.

## Validation
- Windows 11 Pro x64 build 26200, non-admin, installed Runner media a6cb20103449990f10d545f2. Managed Tauri 2.12.2 staging, production Vite assets, debug WebView2 probes A8E8BBC7CEF4FF3E and focusable 54EFA17389C4ADDE (SHA-256 prefixes), desktop-terminal/native-io/native-webdriver, PID-verified loopback and isolated seeded data. Ordinary library check passed and excluded WebDriver from the dependency graph. No release shell run. The 981 release evidence was private dispatch only.
- Sandbox and full Hyper-V reported disabled (InstallState 2). No WindowsSandbox, wsb, Get-VM, VMConnect, VirtualBox, VMware or QEMU launcher found. vmcompute ran but root/virtualization/v2 returned 0x8004100E. Only primary and managed Codex accounts enabled. No authorized guest image or separate interactive login. Enabling features or provisioning users needs privileged setup. A private WebView profile shares Windows associations.
- Registry. 13 Rust tests passed including three private HKCU cases for five formats, repeat, move, repair, removal and conflict. Ran the three ignored installed tests separately, all passed. Before and after, AssocQueryStringW ProgID and merged extension/OpenWithProgids fingerprints matched for all five plus TXT and PNG. HKCU RegisteredApplications matched and zero private roots remained. These are host preservation controls. No isolated effective-default baseline obtained.
- Chromium settings and editor tests timed out globally at 61 passes and 22 unrun. Same two suites passed 83/83 with a longer budget. Settings replies simulated. Source uses quoted executable, --video-editor and quoted %1, then notifies the shell on changes. Identity intended for display is AgentRunnerHub Video Editor.
- For every format below, live Hub registration, actual identity and Open With discovery, Default Apps navigation, protected selection, Explorer process/operand delivery and visible Explorer playback are individually unverified. This includes live relocation, repeat registration/removal, default fallback, preservation of unrelated entries and active sessions or persistence during changes.

| Format | Direct playback, Hub absent / running / minimized (seconds) | Private registry | Explorer |
| --- | --- | --- | --- |
| MP4 | .19→.41 / .25→.62 / .29→.67 | Pass | Unverified |
| M4V | .24→.59 / .30→.70 / .17→.53 | Pass | Unverified |
| MOV | .24→.65 / .44→.85 / .39→.80 | Pass | Unverified |
| MKV | .23→.59 / .13→.31 / .26→.63 | Pass | Unverified |
| WebM | .23→.62 / .43→.83 / .69→1.10 | Pass | Unverified |

- Each direct process received exactly one unchanged operand after the flag. Visible standalone HWND, correct filename, readyState 4 and advancing clock in groups of three and two during compilation. Hub menu survived and minimized state held. Executable and media paths included Korean, spaces, parentheses, ampersand, percent and #. No pixel comparison.
- Native input. Windows delivered trusted 5 and K, seeking from 3 to 9 s and resuming. M effect unobserved. Earlier background K did not pause. Scripted F/Escape resized 1000×700 to 1536×864 and back. Ctrl+O and Save controls used real dialogs via PID-bound messages after correcting a filename field ID. MOV replacement opened paused. X initially disconnected the driver, repeated dismissal exited 0. No manual picker gestures or dedicated Explorer drag source. The 980 Forms drag and scripted drop evidence remain narrower.
- Embedded plus three editors with shared 18 s and distinct 14 s clips played at 1.65/3.76/5.71/7.53 s with separate storage. Early split before inspection had no effect. After all showed 12 thumbnails, Exact and split at 5.4 s changed just one timeline (1/2/1/1), others Fast. Two Fast and two Exact saves succeeded, observed two Exact overlapping one Fast. Waiting Exact canceled without file. Two running Exact jobs raced, 14 s won, loser reported DESTINATION_EXISTS at publish.
- Hub first left three sessions intact. Editor first left embedded usable. Closing during Exact drained in 9.19 s, exit 0. Forced loss stopped observed children by 450 ms, survivor sought to 7 s and next MOV launch reclaimed abandoned session while preserving the live one. No canceled or interrupted destination. Later kill after encoder exit with ffprobe active also left no final file. Atomic rename instant unobserved.
- Six outputs passed ffprobe and full ffmpeg -xerror decode (420/540 frames). Fast hashes matched original, collision and drain matched respective Exact controls, separate retry matched drain. Both source hashes unchanged. Exclusive opens succeeded on all inputs. One OpenConsole still present at 450 ms was later absent. No remaining Hub media requests or editor directories observed. Removed owned pending files, profiles, media, caches, test results and builds. Cargo clean declined missing CACHEDIR.TAG, removed verified task directories directly.
- Timing per 978/980, three fresh 1000×700 Hubs and profiles with same installation, warm OS caches, no clip, 3 s after readiness, Tools click to dialog/enabled at nominal 5 ms polling, 600 ms before each reopen. First pairs in ms 15.1/2300.4, 11.9/2552.4, 15.5/1426.5. Warm enabled 10.7/15.4, 16.6/10.6, 10.9/10.5. Medians 2300.4/10.8 vs 2425/12.3 and 2505/11.1. No material regression seen. Separate loaded runs reached 4831 ms.
- Windows 11 Pro 26200 비관리자 환경에서 Sandbox와 Hyper-V가 꺼져 있었고 사용 가능한 별도 게스트가 없었다. 격리 레지스트리와 네이티브 테스트 13건, 설치 환경 3건, 시간 제한 조정 후 Chromium 83건이 통과했다. 실제 등록, 앱 표시, 기본 앱 이동·선택, 탐색기 실행·드롭, 이동 후 재등록·해제와 세션 보존은 다섯 형식 모두 미검증이다.
- 디버그 프로브로 Hub 없음·실행·최소화 상태에서 형식별 재생을 확인했다. 실제 숫자 5와 K 입력, 네이티브 대화 상자, 소스 교체와 종료를 확인했고 전체 화면은 스크립트로 검증했다. 네 창의 재생·분할 상태는 독립적이었다. 동시 저장, 경합, 대기 취소, 양방향 종료, 강제 종료 후 재실행을 확인했다. 출력 6개 디코딩과 원본 보존을 확인했다. 최초·재개 중앙값은 2300.4/10.8 ms로 기존 대비 뚜렷한 저하는 없었다.

## Findings
- MOV remains unresolved. Reports 978 and 981 used an explicit private class. The chooser and absent process in 981 put that observation before demonstrated startup. Successful direct playback cannot distinguish fixture routing, registration or Windows selection. Retest all five with a release build on a provisioned disposable desktop, recording effective defaults, chooser and process identity before and after moving the executable.
- The generic launch error in 980 did not recur in the matrix or additional concurrent starts. Original stage unknown. Keep separate from MOV. If repeated, capture the first failing status, source acquisition, media reply or decoder state before closing.
- Runner-owned local/runtime/media/operations retained a 5,635,910-byte pending MP4 through relaunch and another export. The encoder command identified it and its hash matched the completed control. A second 48-byte header was attributed by timing (465 ms before replacement profile creation with a 450 ms post-kill wait) and file type, without a captured command path. Removed both after exclusive access checks. Immediate backend reclamation remains unresolved. Review abandoned staging under the Runner owner. Hub has no lease over that shared directory.
- MOV 선택 창 문제는 실행 전 단계로 보이지만 원인은 미확정이다. 별도 Windows 사용자 환경에서 릴리스 실행 파일로 기본 앱과 실제 탐색기 전달 경로를 검증해야 한다. 980의 간헐적 오류는 재발하지 않았으며 최초 실패 단계는 알 수 없다.
- 강제 종료 후 Runner 작업 폴더에 남은 파일 두 개를 정리했다. 하나는 명령 경로와 해시, 48바이트 파일은 시점과 형식으로 판단했다. Hub 세션 회수와 별도로 Runner 담당 범위에서 중단된 작업 파일 정리를 검토해야 한다.
