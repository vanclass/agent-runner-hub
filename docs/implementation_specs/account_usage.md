# Hub account usage observations

## Delivery and lifetime

The Windows native Local Control client includes `account.usage.changed` from source `runner/account` in its authenticated subscription when the Runner advertises that topic. After subscription acceptance, Runner sends retained initial samples followed by live observations in the same notification envelope and sequence. Delivery continues without a separate completion marker or a startup account refresh. The native client validates sequence continuity per connection and subscription and forwards the documented identity, label, timestamp and observation fields through the PTY control channel. A replacement subscription can receive initial samples still retained by that connection.

`Hub.tsx` creates one `HubAccountUsage` store and supplies its receiver to all Runner sessions, including inactive tabs, pooled Runners, restored sessions and restart replacements. The store merges each observation synchronously for the exact account and installation, independently of Runner work activity and sidebar registration or disclosure. Refresh replies feed the same receiver as pushed observations.

## Merge and removal

Within each installation the store keys accounts by the exact, case-sensitive `agent_id` and `profile_name` pair. It retains the `account_label` from the newest sample and orders each supplied field by its own `observed_at_unix_us`. A newer sample replaces only supplied fields. An older sample can fill missing or older fields, and the first retained value wins a timestamp tie. Explicit null records unavailable evidence. Zero remains a value, reset schedules are independent of percentages, and decimal strings retain the exact received text. Nearest finite credit expiry and expiry availability follow the same per-field merge.

Every Hub starts with an empty snapshot and retains observations in memory for its lifetime. Hub startup attempts to delete the obsolete `agent-runner-hub.account-usage.v1` entry from persistent Hub storage without reading it. Live observations are accepted even if deletion fails. Transient Hubs have no persistent usage entry to clean up. Runner shutdown, restart, replacement, tab removal and selection changes leave the snapshot intact. `subscribe` and `getSnapshot` expose immutable, reactive account snapshots. Removal targets the tracked account and its installation. A later valid observation can register it again.

## Sidebar presentation

`SidebarGroupContainer` registers groups as they become visible. The first visible registration sits at the bottom, with later registrations above it. A group that becomes invisible releases its place and registers anew if it returns. When the visible set is empty, the container takes up no space. The management area is bounded separately from Runner navigation.

`SidebarGroup` supplies each group's heading and scrollable body, with optional summary content in the disclosure button. Each group retains its own disclosure state for its visible lifetime. Account Usage registers while at least one account is tracked, across Single Entry and Runner tab selections. Its content reads the Hub store and groups accounts by Provider identity, displaying each observation's `account_label`.

Each visible five-hour or weekly quota places its label, known remaining time and available percentage above a thin progress bar. The bars are green above 40%, yellow above 20% through 40%, and red at 20% or below. Tooltips show exact reset or expiry times where known. A shared minute clock updates the countdowns in the expanded group.

Positive reset credits appear on one row with the count, nearest finite expiry countdown or expiry availability, and Use when the operation is supported for that Codex account. A positive balance appears with up to two decimal places. Positive values below one cent have a distinct display.

Refresh and Remove appear together on row hover or keyboard focus, with Refresh first. Removing a focused account moves focus to the group heading while accounts remain. Removing the last account hides the group and returns focus to navigation if the removal button was focused. A valid later observation registers the account and shows the group again.

## Exact-account operations

The native feature adapter reads `capabilities.account_usage` from authenticated observe, checks advertised operation and Provider support, and sends the exact profile through an eligible connection for the observation's installation. Existing tab and pooled connections can serve accounts independently of their current selection. The adapter projects only account usage response fields and preserves Runner list order. Account Usage does not switch Runner selection or launch a Runner to make a request.

One Hub-level timer drives exact-account refreshes independently of sidebar visibility, tab selection and Runner work. Each five-hour and weekly window uses the same reset cycle rules for both Providers. Its initial refresh becomes due five seconds after the supplied reset timestamp, including fractional seconds. An unresolved cycle or failed read can be retried up to three times, after 10, 30 and 60 seconds measured from the preceding request's completion.

Equivalent refreshes share an in-flight request for the exact account. Each window accounts for the request independently against its cycle at dispatch. Dispatch at or after a scheduled attempt uses that attempt even if the outcome fails or leaves the cycle unresolved. An earlier request can cover the attempt when its accepted reply supplies a percentage or reset timestamp for that window sampled at or after the scheduled time. Completion time sets the next retry delay.

Reply observations and pushed observations reconcile through the same store. A different valid reset timestamp starts a fresh cycle. If its initial delay has elapsed, it is due immediately and uses the existing dispatch path as soon as the account and a connection are available. A repeated timestamp preserves the current cycle's progress, including exhaustion. Post-deadline evidence of increased remaining quota with no next reset timestamp also finishes the previous cycle, including recovery below 100%. A pending reset deadline survives omitted and null reset observations in the coordinator. The sidebar uses merged Provider observations and clears the old countdown when recovery is established without a new deadline.

Inline status shows a running refresh, an unresolved reset or a terminal request failure. After the retry budget is exhausted, Provider observations and manual refresh can still resolve the cycle. Nearest finite reset-credit expiry retains its separate single-attempt refresh behavior. Credit list and redemption operations have their own outcomes and consume no quota retry budget.

Use opens one account-bound modal and reads the current credit list once. The first Runner-provided entry is selected by default. Cancel receives initial focus, and Cancel, Escape or backdrop dismissal before submission leaves credits untouched. Explicit activation of Use submits one exact credit ID. Dismissal is blocked while Use is pending. The dialog distinguishes authoritative consume outcomes from a failure or unknown result, and reports post-refresh evidence separately. A returned list updates the dialog, while any resulting account observation is merged through the existing stream. A consume result does not trigger an extra refresh or an automatic consume retry.

## Source and checks

- [Native projection](../../src-tauri/src/desktop_terminal/account_usage.rs), [native feature transport](../../src-tauri/src/desktop_terminal/features.rs) and [Local Control event negotiation](../../src-tauri/src/desktop_terminal/events.rs). The [Windows authenticated pipe fixture](../../src-tauri/tests/control_handles.rs) exercises event delivery. The [native protocol checks](../../src-tauri/src/desktop_terminal/account_usage_tests.rs) exercise authenticated request shape, capability gating and isolated response projection.
- [Hub store](../../src/hub/HubAccountUsage.ts) and [fleet subscription wiring](../../src/hub/RunnerSessions.ts) and [individual session control binding](../../src/hub/RunnerSession.ts). The [focused Chromium checks](../../tests/e2e/account-usage.mjs) exercise the production Hub with simulated native control notifications.
- [Quota reset reconciliation](../../src/hub/AccountQuotaResets.ts), [deadline dispatch and exact-account operations](../../src/hub/AccountUsageOperations.ts), [Account Usage presentation](../../src/hub/AccountUsage.tsx) and [reset-credit dialog](../../src/hub/ResetCreditDialog.tsx). The [read-only native probe](../../tests/native/webdriver/runner-read-only.mjs) has an explicit `account-usage-read-only` case for installed-Runner capability, refresh, account rendering and opening and cancelling the credit list when credits are available. Redemption and reset-timing checks use controlled fixtures.
