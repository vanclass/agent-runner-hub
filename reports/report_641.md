# Session Report

## 1. Task Info
- Task Number: 641
- Task Title: Add Finalize and Settle to Runner tabs
- Task Title (KR): Runner 탭에 최종 처리와 정산 추가
- Summary: Expose Runner-owned Finalize and Settle on the originating tab for connected suspended and detached Tasks.
- Summary (KR): 연결된 일시 중지 작업과 분리된 작업을 원래 Runner 탭에서 최종 처리하거나 정산할 수 있도록 한다.

## 2. Work Plan
- Use authenticated command availability and retained recovery identity to populate the Runner-tab menu.
- Route Finalize through the existing command transport. Use Runner-issued selection evidence for exact direct settlement when available and the normal Runner selection flow otherwise.
- Preserve composer input and recovery ownership. Verify delivery, restart restoration, retry, retirement, and native tab keyboard navigation where available.

## 3. Work Summary
- Added localized Finalize and Settle actions to the Runner-tab work group. They select the originating tab and reuse Runner's command, foreground input, output, and failure feedback. Foreground replies have their own input so the unsent instruction and attachments stay available.
- Bound the retained detached reference to its original Project or Workspace when Recent Runner Work had the exact matching identity. Settle obtains the existing Runner-issued selection only on explicit invocation and checks that the candidate belongs to the detached workload. It uses ordinary `/settle` when there is no usable exact selection.
- Admitted Task Run settlement discovery from the Hub's main window through the existing native Workload Management request filter. Runner still resolves the candidate and executes the action.
- A confirmed exact settlement receipt retires the detached reference. Failed and cancelled attempts retain it, and a verified subsequent Work allocation supersedes it. The ordinary slash-command receipt carries neither the selected Task identity nor a distinct success acknowledgement, so Hub cannot retire the detached reference from that receipt alone.
- Updated the existing Runner tab work controls specification in `docs/implementation_specs/runner_terminals.md`. Selected the AgentRunnerHub information retrieval policy from its Project index for request routing.

## 4. Validation Evidence
- Three focused Chromium cases passed. They covered suspended Finalize delivery, originating-tab selection, foreground input with a retained draft and attachments, exact settlement after reload, same-number candidate disambiguation, rejection and retry, a late successful receipt, ordinary selection fallback, and replacement by a newer admitted Work.
- Five related Chromium regressions passed for Task and Issue detach receipt ordering and late Workload Management settlement receipts. TypeScript, English and Korean catalog integrity, and whitespace checks passed.
- The first Windows probe reached Runner's Finalize confirmation, cancelled it through foreground input, and verified Up/Down tab selection and WebView focus. It timed out waiting for direct settlement because the native request filter excluded settlement discovery from the main window. After the filter correction, the second run verified the exact direct receipt, retained draft, retirement from the context menu, and removal of the intended worktree while the same-number Task in another Project remained intact. Its final text assertion expected English. Runner rendered the success output in Korean, so the probe now checks either supported language without printing the full terminal buffer.
- The final `task-tab-finalize-settle` Windows probe passed with the current build and released its fixture resources. It verified native Up/Down selection and focus, Runner's Finalize confirmation and cancellation, direct settlement on the originating Runner, localized terminal completion output, and target retirement. The ordinary selection fallback, failure retry, attachment preservation, and restart restoration were exercised in renderer fixtures. Native Finalize approval and native completion of the ordinary selection fallback were outside the exercised paths.

## 5. User Verification Message
- Choose Finalize from a connected suspended Task's tab menu and review Runner's confirmation. After detaching a suspended Task, choose Settle from that tab. Runner either receives the exact candidate or opens its ordinary selection flow. The originating tab retains its instruction draft and attachments during either interaction.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"641","task_workload_id":"86dcceda84644475a58c3cf07e5e0179"}
<!-- TASK_END_RUNTIME_METADATA_END -->
