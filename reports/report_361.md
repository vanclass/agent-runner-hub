# Session Report

## 1. Task Info
- Task Number: 361
- Task Title: Restore direct text input in Runner terminals
- Task Title (KR): Runner 터미널에서 직접 텍스트 입력 복원
- Summary: Relay ordinary terminal text to the active Runner PTY while preserving internal replies, Hub shortcuts and authenticated submission.
- Summary (KR): 일반 터미널 텍스트를 활성 Runner PTY에 전달하고 내부 응답, Hub 단축키 및 인증된 제출 경로를 유지한다.

## 2. Work Plan
- Trace xterm keyboard, IME, paste and protocol-reply paths into the session-owned PTY queue.
- Restore text input with negotiated Win32 encoding and preserve the independent composer and Hub shortcut paths.
- Extend focused browser and native acceptance coverage, update the terminal specification and run the build and applicable checks.

## 3. Work Summary
- Restored focused xterm text, IME and paste through the existing session PTY queue. Negotiated Win32 mode uses UTF-16 input records and VT mode keeps xterm's bracketed paste behavior.
- Kept protocol replies on xterm's internal origin path and rejected user-originated terminal controls. Preserved Hub shortcuts, authenticated composer admission and session ownership.
- Updated browser fixtures and the terminal contract. Added a Windows focus-required case that observes the installed Runner's model menu after a single Computer Use key action.

## 4. Validation Evidence
- `npm run build` passed after the final application source changes.
- Thirteen focused Chromium checks through `runners.spec.mjs` passed. The fixture captured exactly one Win32 record for `2` on the intended PTY and covered ASCII, Shift, AltGraph, Korean, Unicode surrogate pairs, completed IME composition, paste, VT mode, special keys, shortcuts, protocol replies and authenticated submission.
- The Windows native PTY test `independent_unicode_input_resize_exit_and_termination` and all 23 native-probe lifecycle and ownership tests passed.
- In the Windows focus-required run, Computer Use focused the terminal and issued one native `2` key to the dedicated Hub at PID 41936 and HWND 2426914. A read-only WebDriver observation on the same Hub's PID-checked listener showed that the owned Runner PTY opened the `gpt-6.2-astra` reasoning menu. Computer Use confirmed input, presentation, lease and worker settlement before the Hub exited normally and released its listener.
- The first probe timed out during the desktop handoff. Its Computer Use lease settled and the exact Hub exited. The second probe's original highlight assertion timed out because Runner opens a submenu. The separate PTY observation verified that transition. The probe now checks for the submenu. Syntax and lifecycle checks passed after the correction. The actual Windows evidence comes from the single key issued before that correction.

## 5. User Verification Message
- To see the behavior in Hub, submit `/model` from a Runner tab's composer, focus its terminal and press `2`. On the verified installed Runner, the reasoning menu opened for the second model option.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"361","task_workload_id":"8d82342edeff4a81910b72e18493c670"}
<!-- TASK_END_RUNTIME_METADATA_END -->
