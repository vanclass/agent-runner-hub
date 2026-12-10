# Session Report

## 1. Task Info
- Task Number: 654
- Task Title: Windows native long-instruction acceptance and Direct Root recovery
- Task Title (KR): Windows 네이티브 긴 지시 검증 및 Direct Root 복구
- Summary: Verify long instruction following in the Windows Hub and investigate the shared Direct Root change from task 651.
- Summary (KR): Windows Hub에서 긴 지시 제출 후 최신 로그 따라가기를 검증하고, 작업 651에서 변경된 공유 Direct Root 설정을 조사한다.

## 2. Work Plan
- Review task 651 evidence and trace the existing native Work submission and preference owners.
- Use an isolated native session to exercise composer Enter and Send without redundant configuration checks. Correct fixture setup that writes shared preferences.
- Restore Direct Root only from authoritative prior-value evidence and only if the current setting still belongs to the reported side effect. Record native observations and any unavailable prerequisite separately from Chromium evidence.

## 3. Work Summary
- Removed the semantic Work fixture's Provider, mode and Direct Root edits. The two viewport cases use the owned Runner's startup observation and require an eligible Direct or Pure Direct context. They issue neither an explicit configuration inspection nor a wait for the configuration menu. Single Entry retains its explicit settings choices.
- Traced the previous write to the Direct Root field edit in task 651's native Work setup. Runner's Direct policy owner publishes that field to the shared preference even when the probe later times out. The active preference still records revision 126 and the removed task 651 worktree. Task 651's retained command results show the value after the write. The neighboring session snapshot with an empty root describes its Task Run context and supplies no saved preference value. The preference owner retains no historical copy.
- Left the current Direct Root in place because the previous saved value could not be established. The viewport implementation did not change.

## 4. Validation Evidence
- The Windows x64 Hub build and ordinary native library check passed. Both Windows WebView2 probes reached their own installed Runner session. The multiline Enter case and wrapped Send case each observed an unbound Task Run session and stopped before Work submission. Both Hub processes exited normally and released their listeners and isolated profiles. Evidence is under `temp/native-probe/e99e040a-cbfa-4c28-b020-10aa72d52430`.
- The native prerequisite is an idle, authenticated Direct or Pure Direct Runner with a usable working directory inside the isolated Hub probe. The installation starts unbound in Task Run, and its remembered Direct Root directory is gone. The supported Direct mode selection uses the shared preference owner, so choosing a replacement directory for the test would write the preference. The native instruction tail, post-collapse resizing and following, and preservation of deliberate history navigation through delayed output and resize completion remain unverified. The probes stopped before they could observe a viewport defect.
- SHA-256 comparisons before startup and after both probes settled showed byte-identical `direct-policy.json`, `runner-settings.json`, and `runner-preferences.json`.
- Task 651's seven passing Chromium checks remain applicable because the production renderer and these checks did not change. They cover both submission controls, the long instruction tail, later output, and deliberate history navigation across delayed output and resize. Task 651's separate native terminal-command pass still covers terminal Enter and short command following.
- The edited probe passed Node syntax and diff checks. Its UTF-8, LF endings and Korean text were preserved. The focused Node run passed 15 of 16 checks. The existing WG3 visible-tab fixture assertion differs from the unchanged mounted Runner helper by an extra `dispatchWork: undefined` property. That check does not exercise the edited semantic Work fixture.

## 5. User Verification Message
- Both Windows long-instruction cases can resume when an isolated Hub probe can create an authenticated, idle Direct or Pure Direct Runner with an existing working directory.
- To restore the shared preference, identify the previously saved directory. The current value still points to the removed task 651 worktree. A confirmed directory can be selected through Runner's existing Direct Root control.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"654","task_workload_id":"a84d2861dd3d4364b08f1a24d90c5c50"}
<!-- TASK_END_RUNTIME_METADATA_END -->
