# Task Report

## Task Info
- Task Number: 880
- Task Title: Audit Runner alerts and prevent historical interruption replay
- Task Title (KR): Runner 알림 점검 및 과거 중단 알림 재발 방지
- Summary: Hub handled corrected live signals. Fixed duplicate alerts from inventory progress and verified Plan Reviewer output live and after recovery with controlled data.
- Summary (KR): Hub가 수정된 실시간 신호를 처리함을 확인했다. 초기 목록의 진행 갱신으로 과거 중단 알림이 반복되는 문제를 고치고 제어된 데이터로 실행 중 및 복구 후 Plan Reviewer 표시를 확인했다.

## Purpose
- IssueRun repeatedly stopped with manual Resume required while the Runner tab became green and idle and neither an interruption popup nor an interruption sound appeared. Users must be able to recognize genuine interruptions and required actions reliably, including subsequent interruptions after Resume. Plan Reviewer messages must also remain visible through normal Hub log viewing.

## Work
- Runner 7345 supplied the missing activity and incident evidence per the assignment and Work v1 contract. Hub already treated activity and incidents independently. No change to Runner, tab classification, preferences, dispatch, or Agent rendering. AgentRunnerHub (root, revision 230a8a7) had no registered design domains for the web UI marker, toast or log.
- Confirmed a separate Hub replay defect. Initial inventory silently loaded incident 2, then a later progress event with the same ID triggered delivery. RunnerWork now remembers the suppressed ID on that attempt only. HubWorkNotifications includes it in its existing comparison. Tracked missed transitions still go through normal admission. No persistent ledger.
- 두 입력 경로의 공통 Work 병합과 알림 전달을 점검했다. 최초 목록에서 알리지 않은 중단 번호를 해당 시도에 한해 기억하여 같은 중단의 진행 갱신은 무시하고 재개 후 새 중단은 알린다.

### Event coverage

Paths below are relative to src/hub unless noted. Both means a Windows desktop card if enabled and the selected category sound if globally enabled and non-Silent. W = work-notifications.spec.mjs, S = runner-status.spec.mjs, D = runner-work-discovery.spec.mjs, N = Windows WebDriver. Source-only rows share the indicated owner.

| Mode or operation | Event | Popup / sound | Handling and disposition | Evidence |
| --- | --- | --- | --- | --- |
| Runner tab, Single Entry, terminal | Submit, status, observe, list, push | No / no on admission | runnerSubmission, RunnerTabSubmission and typed Brief/Run converge on authenticated Work or committed Run receipts. Input deliveries excluded. | D, composer-submission, W Single Entry |
| Pure Direct, Direct | Success, started interruption, browser authentication | Both per event | Existing terminal success, incident and request ID handling | W modes, authentication, reconnect |
| Task | Admitted not_started failure, terminal or suspended | Both, preparation card / interrupted | Observation survives allocation. Pending retry rearms. Ordinary rejection silent. | W preparation, both surfaces |
| Task | Execution, validation, repair exhaustion, pause, recovery | Both on confirmed interruption or eligible failure | Positive ID independent of owner. Pending retries and validation alone silent. | W Task and v1, composer recovery |
| Task | First publication, Finalize, independent Settle, cleanup failure | Both per eligible result | RunnerWork and TaskOperations keep first revision and unread state. No second success at settlement. Operation failure separate, legacy success without revision only when supported. | W publication, reconnect, operations |
| Issue | User pause, lifecycle or stage stop, Resume | Both for new incident | No group or owner filter. Mixed independent of incident. No alert for automatic plan correction. | N issue-interruption-events, W, S |
| Issue | Finalized, aborted, versioned group action | Both on eligible success, legacy abort or new request | Typed Run receipts and matching Work deduplicate. Resolution retires requests. | W typed Run, requests |
| Subagent | Invocation success, interruption, output correction | Both per eligible result | Existing provisional binding and invocation scope. Reusable session state alone silent. | W binding, N subagent-binding-toast |
| Design, Art, Language | Work success or discussion | Both for eligible Design success and Art design_advisor only | observeSuccess excludes Language and intermediate Surveyor/Artist turns. Ordinary exchange silent. Started incident and actionable gates shared. | Source, art-run.spec.mjs |
| All | Account, foreground response, restart, termination confirmation, auth/model/capacity recovery | Both for independent actionable request | attentionRequests and workRequest track fresh additions. Menus, waiting and normal Planner/Reviewer exchanges silent. | W attention, authentication |
| All | Started failure or abnormal exit | Both when eligible | Terminal failure or Task lifecycle failure, nonzero exit during pending live started Work. Zero incident, explicit termination and normal exit alone silent. Missing field retains legacy scoped handling. | W reconnect, cancellations, modes |
| All | Restoration, coverage gap, duplicate | No / no for history. Both for missed eligible live event | Repaired baseline replay. Existing session/generation, start, owner revision, observation, incident, pendingWork and notice checkpoints preserved. | W inventory regression, restored Task, D |
| Workload | Successful identified export with archive | Both | useWorkloadOperations → workloadManagement → useHubWorkloadManagement. Per-channel dedup allows late archive card without replaying sound. | W active Issue export, preferences |
| Workload | Other announced results including cleanup, tag, recovery, reissue, settle, export failures | No / completed or failed | Intentional sound only. Skipped, cancelled, allocated and ordinary reads silent. Independent Task operation receipts as above. | Source, W export failures |

Native desktop_terminal/control.rs, events.rs and work.rs decode activity and validate Work. runnerControl filters stale generations, serials and Issue revisions. RunnerSession projects activityPresentation to RunnerTabAppearance. HubWorkNotifications and useWorkNotificationPopups feed Hub.tsx → notificationDispatch. desktopNotifications queues replacement and clicks through desktop_notifications.rs and DesktopNotificationStack. notificationSounds and notificationSoundPlayback independently select, read via notification_sounds.rs, decode and start Web Audio.

## Validation
- Regression reproduced in Chromium before repair. Historical incident 2 updated at event 4, then Resume at 5 and a new stop at 6 produced two stop.wav requests and card ID 2. After repair only the new stop delivered (one request, card ID 1).
- The combined Playwright selection hit the 120 s suite limit after 50 passes with 15 unrun. Smaller overlapping selections passed (10, 15 and 16 tests). Covered the interrupted run’s remaining log/notification paths, both submission surfaces, gap reconciliation via status and observe, error isolation, global mute, Silent, popup off, preference persistence, clicks, replacement and unread behavior. No full-suite claim. git diff --check passed.
- Green idle symptom — controlled IssueRun snapshots showed running → suspended → suspended on duplicate → running after Resume → mixed (1 active, 1 suspended). Chromium also checked verified idle, attention, unknown and older revisions. A focused rerun passed with /status completed and INTERACTIVE_READY on an older idle revision (59) after suspension (60). The marker remained suspended and then accepted verified idle (61).
- Popup symptom — Windows probe used Work events 1–5 in one connected Hub tab. Incident 2 produced one visible Work Interrupted card, progress 3 retained ID 1, Resume 4 preceded new incident 5, which replaced it with ID 2 even while mixed.
- Sound symptom — the same native probe selected a WAV in Settings. Excluding selector preview, exactly two WebView sources played to completion, one per incident. Duplicate and Resume added no starts. Output gain muted by the fixture. Physical audibility unverified.
- Live Plan Reviewer — work-pages.spec.mjs sent fragmented public agent_message content with matching IssueRun PTY ranges and a running Work before completion. The mounted mixed reader displayed three Agent headings and the expected progress, execution result, usage, review decision, approval and execution-time replan text once in order.
- Restored Plan Reviewer — after simulated process loss, Recover and page 2 showed the same headings and paragraphs once. The fixture supplied only public content. Real model emission and upstream redaction were not tested. Cold work.history for IssueRun separately provides the Reporter summary per contract, not a full Reviewer transcript.
- 제어된 중단, 반복, 재개 및 혼합 상태의 새 중단에서 표시와 알림을 확인했다. 실제 스피커 출력과 실시간 모델 실행은 확인하지 않았다. 복구 후 보존된 페이지에서 동일한 검토 메시지를 중복 없이 확인했다.
- Windows background WebDriver, isolated Hub profile and connected Runner, controlled observations injected at RunnerControl.receive. Earlier runs passed Subagent binding and replacement. One request probe timed out on playback after clearing attention in the same call. A rerun missed a suspended marker and request card while the real idle session could still update the synthetic timeline. These failures alone do not establish a production loss. The fixture now holds attention through observation, checks retirement and isolates same-session idle samples during injection. Final native run 34e5de68 passed issue-interruption-events and notification-sound-events (including Task publication before settlement and user request). The main window was backgrounded. Native card visibility and WebView playback were checked separately from Chromium marker rendering.
- The controlled paths establish Hub behavior given corrected observations. The original provider stop, raw Runner wire emission and a real manual Resume were not replayed. No remaining Runner defect was demonstrated.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"880","task_workload_id":"025c0b015c2a4229be1f332aacf44f68"}
<!-- TASK_END_RUNTIME_METADATA_END -->
