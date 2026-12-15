# Session Report

## 1. Task Info
- Task Number: 743
- Task Title: Approve Runner Finalize from the menu and notify at publication
- Task Title (KR): Runner 메뉴에서 Finalize 승인 및 게시 시점 완료 알림
- Summary: Bind one-click approval to the authenticated workload and expose published revisions while cleanup continues.
- Summary (KR): 인증된 작업에 한 번의 클릭으로 승인을 전달하고 정리 중에도 게시된 리비전과 완료 알림을 제공한다.

## 2. Work Plan
- Trace Runner capability, selection and receipt contracts through native and renderer owners.
- Bind dedicated approval to a fresh matching inspection and reconcile uncertain delivery without replay. Preserve manual interaction.
- Merge publication separately from termination, route it through existing notifications and revision actions, and update the affected presentation and specifications.
- Exercise focused ordering and failure cases and check Windows and isolated Runner flows separately.

## 3. Work Summary
- The Runner menu now describes immediate Task termination and publication in English and Korean. The action requires the authenticated command, connected Task reference, operation coverage and both v1 capabilities. Hub inspects only on selection because the one-use approval evidence cannot be cached or inferred. The native adapter checks the connection and sends only Runner fields. Manual /finalize retains the interactive path.
- TaskOperations owns the first exact nonblank revision and terminal outcome per authenticated Runner operation. It reconciles pending work across baseline changes and retains terminal evidence across late pending updates. HubWorkNotifications routes completion, unread and later attention through existing owners. The existing popup callback supplies revision copy and Send Revision. Runner retains execution, settlement and cleanup authority.
- Updated existing specifications docs/implementation_specs/runner_terminals.md and hub_preferences.md for the changed menu and notification timing. The existing IMPLEMENTATION_SPEC_INDEX.md routes still apply. Source owners include runnerTabWork.ts, runnerWork.ts, HubWorkNotifications.ts and desktop_terminal/workload_actions.rs. Coverage includes recovery_tests.rs, runner-tab-menu.spec.mjs, work-notifications.spec.mjs, work-completion-url.spec.mjs and the Windows task-cross-project-export.mjs probe.

## 4. Validation Evidence
- Windows integration passed in native probe task-tab-finalize-settle, invocation 480219f4-3b9f-4a02-92c3-95ae146b0775. The background Windows WebView ran this Hub against installed Runner Local Control with three disposable recovered Tasks and isolated local bare Git remotes. The prior completed Turn was fixture data. Runner executed actual approval, publication, synchronization and cleanup. A fixture post-merge delay held synchronization for 15 seconds.
- Finalize published 09b1deecffd98809ced19c5b2e2b8e863a20e800 at 155671.1 ms on the WebView clock. By 156330.4 ms the Work Completed card had been clicked, the clipboard request matched and audio had started. Operation success arrived at 185122.2 ms. No confirmation state or additional request sound appeared during the dedicated action.
- Independent Settle published 1487807a1ae11ebb6a929dad91c9bba7cd42c3bd at 226229.8 ms. Popup click, exact copy request and audio start were observed by 226595.1 ms. Success followed at 250645.0 ms. Both operations remained pending with running activity when the card was used. Each added one sound start. The probe muted audio and captured clipboard IPC, leaving physical audio output and the OS clipboard untouched.
- The mounted 86-column xterm showed Korean Finalize evidence in both paths. The destructive consequence wrapped across two rows. White and blue heading and target, red consequence, yellow advisories, gray detail and branches remained distinct. No blanket warning styling appeared. Manual /finalize through authenticated command IPC displayed 계속하시겠습니까? with 아니오 selected and 예 available. Interactive acceptance was not submitted.
- Earlier Windows attempts exposed missing disposal evidence in a synthetic paused Task, a pre-publication failure, and incorrect popup and prompt selectors. The revised disposable Turn fixture and targeted observations resolved these checks. Rust workload_ filter passed five tests with one unrelated installed-worker test ignored. The English/Korean catalog passed four tests and 1294 keys. TypeScript passed. The final timeout diagnostic refinement was checked separately in the renderer.

- Simulated Chromium transport passed all 11 focused cases with a 300-second suite limit. The first combined run reached the harness deadline after assertions. A later test incorrectly expected the earlier rejection to disappear. The corrected check verifies that late acceptance removes only its own uncertainty notice. Coverage includes response-before-admission, stale approval and fresh action, duplicate action lock, session replacement, capability absence, missed publication on reconnect, silent history, reordered updates, duplicate delivery, concurrent Runners, failure after publication, unread, independent preferences and exact revision-send arguments. No external ChatGPT message was sent.

## 5. User Verification Message
- The dedicated menu action approves Finalize immediately. Use manual /finalize when you want the interactive choice. On supported Runners the completion popup can copy or send the exact revision while cleanup continues. A later failure can still require attention. Windows verification used isolated publication targets, muted audio and captured clipboard calls. ChatGPT dispatch was checked at the simulated integration boundary.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"743","task_workload_id":"603324f59e234a2692263ced76dedb9e"}
<!-- TASK_END_RUNTIME_METADATA_END -->
