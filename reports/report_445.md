# IssueRun Candidate Report

## Task Info
- Task Number: 445
- Task Title: Restore Runner-tab message delivery across Run Modes
- Task Title (KR): 러너 탭 메시지 전달 복구 및 전체 실행 모드 점검
- Summary: Restored targetless Task Run delivery, surfaced Runner responses and local holds on the issuing tab, and verified the input routes for all five Run Modes.
- Summary (KR): 대상이 지정되지 않은 Task Run의 메시지 전달을 복구하고, 요청한 러너 탭에 응답과 전송 보류 사유를 표시했습니다. 다섯 가지 실행 모드의 입력 경로를 점검했습니다.

## Work

### Plan

- Trace ordinary Send, follow-up, slash commands and Issue Run Brief/Run through their existing renderer and native owners.
- Preserve Single Entry configuration, reference consent and draft ownership while allowing Runner to decide Target admission.
- Verify correlation and visible outcomes with focused fixtures and the existing isolated native entry. Update the Runner terminals specification with observed behavior.

### Implementation

- The Runner-tab composer forwards initial Task Run text as entered when an exact Target binding cannot fill missing Owner or Project fields. Complete explicit Targets pass through. Single Entry still resolves its configured defaults on its reserved Runner.
- The originating tab displays local holds with their reason, Runner rejection codes before a Work identity exists, and unconfirmed delivery guidance. A correlated rejection without Work settles the request and releases its pending state. A bare `/run` waits for reconciliation when the earlier Brief delivery is unconfirmed. Undo, attachment review and recovery stay with their existing owners.
- Checked the AgentRunnerHub Project policy index and applied its Runner information retrieval policy. Reused the existing authenticated observations and request owners without adding calls. Updated the indexed [Runner terminal specification](../docs/implementation_specs/runner_terminals.md#single-entry-assignment).

| Run Mode | Routes checked |
| --- | --- |
| Pure Direct Run and Direct Run | Ordinary Send and active follow-up use `work.submit`. Eligible slash text uses the authenticated command path. |
| Task Run | Initial and active input use `work.submit`. Only initial text can receive Target defaults. |
| Issue Run | Ordinary Send and Discussion input use `work.submit`. Typed `/run` uses `run.invoke`. Brief stages with `brief.stage` before its separate Run request. |
| Subagent Run | Ordinary Send uses `work.submit`. Slash commands use the authenticated command path. |

The renderer retains session, generation, foreground, configuration and reference checks. The native bridge validates the payload and advertised operation and correlates replies to the original request. Dispatch, admission and Work start have distinct evidence.

## Validation
- The renderer delivery batch passed 31 cases covering all five modes, same-session rejection before Work identity, Task Run metadata, queued drafts, and held and reviewed Issue Run references. After preserving the shared helper's strict default behavior, its focused dispatch batch passed 19 cases and the canonical Runner parser suite passed all four checks.
- The command and settlement batch passed 16 cases covering typed Run, rejection and uncertainty, Undo, Brief staging and Run, attachment ownership and foreground exclusion. The native Rust Work protocol passed 17 cases covering wire validation, identity, capabilities, bare rejection and reconciliation.
- The TypeScript and Vite build and all four locale checks passed. The queued-startup case passed. Three other startup fixture assertions reproduced on the frozen baseline. The close fixture expected `pty-3` and observed `pty-1` in both runs. The startup failure and typed-Run fixtures also reproduced their assertions at the baseline.
- Isolated Windows WebDriver passed the three installed-Runner cases with confirmed unset Targets. Issue Run request 20 reached its Runner and showed `RUNNER_NOT_IDLE` on the issuing tab. Task Run request 18 received a dispatch acknowledgment and then a matching `TARGET_REQUIRED` rejection on its tab. Both rejections preceded Work identity and start.
- In the native Issue Run reference case, the first Send showed the explicit review instruction and sent no Work request. After review, inventory request 28 verified the exact registered reference on the issuing Runner before request 30 delivered the original instruction to that same Runner. The tab displayed `RUNNER_NOT_IDLE` from the matching request. The capture records no Work identity or start.

## Review
- Scope and encoding checks passed for the Candidate paths. The frozen source revision and report identity match the Runner handoff. The Candidate is ready for independent Review.
- On an unset-Target Runner tab, submit ordinary text and check that the response or rejection appears on that same tab. With existing pending references, check the displayed set and choose **Include other pending references** before sending. For a rejected draft, Undo restores its text.
- The original Issue Run screenshots establish the visible starting state. The native cases verify the current flow with an installed Runner, while the historical branch that produced the reported silence remains unknown.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-180","work_group_id":"hub-runner-tab-delivery","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
