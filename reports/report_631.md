# Session Report

## 1. Task Info
- Task Number: 631
- Task Title: Deliver Hub input through Runner Local Control
- Task Title (KR): Hub 입력을 Runner Local Control로 전달
- Summary: Make Single Entry and Runner tabs preserve submitted input and surface authoritative Runner diagnostics.
- Summary (KR): Single Entry와 Runner 탭에서 제출한 입력을 보존하고 Runner의 진단을 표시한다.

## 2. Work Plan
- Trace both composers through configuration, allocation, reference preparation, shared delivery, and native Local Control against the current Runner contract.
- Remove duplicated admission and input rewriting while preserving destination identity, explicit configuration, foreground routing, and reference ownership.
- Verify affected tests and focused Windows Hub-to-Runner behavior, update the directly affected specifications, and record any unresolved observations.

## 3. Work Summary
- Both composers share Work and Brief delivery and the same canonical command routing. Runner owns command syntax and availability, instruction admission, Target parsing, and execution restrictions. Single Entry allocates using observed idle and reservation state. It no longer uses the availability of `/target` and `/files` as allocation criteria or refreshes an already authenticated destination simply to submit text.
- Hub retains startup readiness, exact session and connection ownership, captured explicit configuration, foreground PTY framing, and attachment leases and consent. Ordinary commands skip attachment inventory. Unattached active Task and Direct follow-ups preserve their existing path. Empty preflight uses one inventory page, and only a registration mutation needs another inventory sample.
- An installed-Runner probe caught a draft submitted while the applied mode was already visible and Quick Settings still held the assignment lock. The tab now waits on the existing lock and checks the captured destination before touching references. The queued draft remains separate from subsequent edits.
- Native Local Control measures the complete JSON frame including its newline. Its submission queue binds input to the authenticated hello generation. The Hub distinguishes native unsent results, correlated Runner refusals and uncertain delivery. Known Runner input diagnostics stay in xterm with the original receipt available, and late outcomes retain the originating draft and attachment identities.
- Reviewed the Workspace AgentRunnerHub policy index and its Runner Information Retrieval policy. Updated the Runner Terminals implementation specification for the shared submission path and removed stale admission and input-limit descriptions.

## 4. Validation Evidence
- TypeScript and Vite built successfully. Focused Chromium batches passed 33, 21, 25 and 6 checks. They exercised both composers with complete and incomplete Target blocks, exact multiline Unicode and whitespace, unknown and unavailable commands, slash payloads above 4096 UTF-8 bytes, native-not-sent simulation, Quick Settings and allocation, startup and active follow-ups, foreground PTY delivery, Brief/Run, pending-reference consent, late outcomes, and failed-draft recovery. The configuration-lock regression check preserved both the queued instruction and the newer draft. The startup check also cleared the native hello generation until authentication and still delivered the captured draft to the correct Runner.
- Four exact tests in the compiled Windows Rust harness passed. They covered the serialized frame boundary including LF, the original correlated `INVALID_WORK_REQUEST` receipt, exact command text and Work input containing whitespace, NUL or command-like text.
- The before-Work reply fixture delivered `"  안녕 🌍\n    preserve this  \n"` from each composer and retained the correlated `INVALID_WORK_REQUEST` receipt with no Work observation. The simulated xterm displayed the supplied diagnostic. Tasks 6689 and 6691 exercised the actual authenticated Runner shape refusal. A correctly formed Hub Work submission cannot manufacture that wire-shape error through its normal typed entry point.
- The Windows native `terminal-commands` probe passed against the installed Runner. The Runner tab sent `/help` (request 7, accepted), `/sta` (13, `UNKNOWN_SLASH_BLOCKED_BY_STATE`), `/resume` (14, `COMMAND_NOT_ALLOWED_IN_STATE`), and `/files __hub_invalid_argument__` (19, `RUNNER_COMMAND_USAGE_INVALID`). The latter three codes and their Runner-owned guidance appeared in the actual xterm buffer. The probe released its owned resources.
- The final Windows native `composer-rejections` probe passed and released its owned resources. Both composers submitted `"Target\nOwner: Workspace\n\n  안녕 🌍  \n"` unchanged. The Runner-tab request was 16 and the Single Entry request was 15. Both correlated receipts settled with `TARGET_MALFORMED` and a zero start event. Each retained xterm buffer displayed that code once, the missing `project` field, `parse_target_block`, and the action “누락된 Target 필드를 추가한 뒤 Runner를 다시 실행하세요.” The probe accepts either Runner locale.
- Both native composers sent `"  /hub-631-unknown  "` with its surrounding spaces, `/files __hub_invalid_argument__`, and `/resume`. Their respective Runner codes in xterm were `UNKNOWN_SLASH_BLOCKED_BY_STATE`, `RUNNER_COMMAND_USAGE_INVALID`, and `COMMAND_NOT_ALLOWED_IN_STATE`. The Runner-tab request IDs were 17, 18, and 19. Single Entry's requests were 4, 6, and 4 in three independently allocated sessions.
- The historical `INVALID_WORK_REQUEST` incident has no retained original request or correlated emitter, so its cause remains unconfirmed. This task verified the corrected Hub path with native refusals and verified valid instruction delivery with controlled fixtures. It did not run a genuine Provider workload or verify native macOS or Linux.

## 5. User Verification Message
- Enter instructions in either composer to send the current draft. The assigned Runner terminal shows actionable Runner refusals. Hub reports local send failures and unconfirmed effects separately. Undo and the existing failed-draft action recover text without resending it.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"631","task_workload_id":"71d352203d3e4438b3d32a29b374c51c"}
<!-- TASK_END_RUNTIME_METADATA_END -->
