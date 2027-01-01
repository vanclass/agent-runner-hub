# Task Report

## Task Info
- Task Number: 1003
- Task Title: Verify fullscreen controls during interrupted hiding on Windows
- Task Title (KR): 전체 화면 설정 복원과 Windows 동작의 남은 검증
- Summary: Both fullscreen layouts reversed with stable video and focus at 120 DPI. Other native checks remain open.
- Summary (KR): 120 DPI에서 전체 화면의 두 하단 표시 방식 모두 숨김 도중 입력하면 영상 위치와 포커스를 유지하며 다시 나타났습니다. 다른 배율과 실제 클립보드, 탐색기, 파일 연결 검증은 남아 있습니다.

## Purpose
두 창이 표시 설정을 바꾼 뒤에도 다음 실행에서 두 값이 함께 복원되고 각 창의 편집 내용이 유지되는지 확인합니다. 기존 화면과 PNG 저장 시험에서 확인하지 못한 타임라인 표시, 배율별 배치, 클립보드와 탐색기 동작을 구분해 사용자가 실제로 확인할 수 있는 결과와 남은 한계를 밝힙니다.

## Work
- The reviewer identified a gap in WG-05 observation 5 (H4-interrupted-overlay). The earlier screenshots captured settled controls. I extended tests/native/video-display.mjs to dispatch a synthetic pointer move while both bars are moving out. The test observes each layout through reversal and settling, records animation frame times and checks the focus owner, window blur events, visibility, cursor and video bounds.
- I kept the production editor, staging bindings, permissions and settings unchanged. Both layouts share src/hub/videoEditor/overlay.ts and commands.css. No specification impact. The route from docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md to video_editor.md still describes these overlays and tests/native/video-restart.mjs accurately. The AgentRunnerHub PROJECT_POLICY_INDEX.md retrieval entry does not apply.
- Observations 4, 9 and 13 remain incomplete for the Windows conditions below. WG-04 retains integrated export checks. Runner owns this Candidate's local revision and publication.

## Validation
- On Windows x64 at 705dcd1b0a53dbd37eb453444d519d9ee6238381, node tests/native/video-restart.mjs built the frontend and staged debug editor and passed the ordinary Cargo check. In native1.log the sampler missed halfway across a 320 ms frame gap. I moved the wake threshold to a quarter of each bar's height. In native2.log reversal occurred but the timer ended before three settled samples. I waited for three additional frames. The first passing run in native3.log still had a 312 ms timeline gap. I moved the timeline interaction after the full hide and reveal.
- Focused reruns reused the same compiled executable with a fresh private hive, profiles and numbered clip at its bound staging path. Only the JavaScript probe changed. The final run in native4.log passed with three normal process exits and unchanged clip bytes. Node syntax and git diff --check passed. The two editors kept separate 3 s and 7 s splits across overlapping preference commands and undo/redo. The unrelated value survived and the third process restored stretch and timeline.
- At 120 DPI the paused fullscreen WebView recorded 53 timeline and 62 seek-only samples. At wake the top edge was at −10.42 CSS pixels. The bottom bar started at 742 and reached 773.79 with timeline, or moved from 824 to 834.42 without it. Both reversed through intermediate positions to their starting edges. The cursor went from auto to none and back. The focused stage never blurred and video bounds stayed at 1536×864 from the origin. No sampled visibility loss or second reversal occurred. This measures rendered geometry and computed styles with synthetic input. It cannot resolve compositor behavior between frames or physical pointer motion.
- The unchanged product keeps WG-03's physical drag, marked return, keyboard and intrinsic PNG evidence applicable. The final run also checked the hidden state, nested edge menu, Escape and normal timeline. The PNG sink had zero differing bytes at 640×360 paused and playing. The Explorer sink received the exact source argument.
- I retained generation 1 host.log and report_1003.md limits. H3/H6 need isolated clipboard readback in both states after private station error 5. H3 needs selection readback in a dedicated Explorer window because the existing shell is shared. H1–H7 need representative views and interaction at another scale because both monitors measured 120 DPI. H6/H7 need an approved separate Windows account and release EXE to check five-format registration, Settings, user choice, double-click playback, relocation and defaults before and after. No primary settings changed.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-204","work_group_id":"WG-05","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
