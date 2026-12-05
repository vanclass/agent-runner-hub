# Hub account usage observations

## Delivery and lifetime

The Windows native Local Control client includes `account.usage.changed` from source `runner/account` in its authenticated subscription when the Runner advertises that topic. The native account usage projection forwards only the documented identity, label, timestamp and observation fields through the existing PTY control channel. Delivery starts with new observations. Reconnection and subscription repair resume future observations while preserving retained samples.

`Hub.tsx` creates one `HubAccountUsage` store and supplies its receiver to all Runner sessions, including inactive tabs, pooled Runners, restored sessions and restart replacements. The event's account identifies the observation even if the Runner's current selection has changed.

## Merge and removal

The store keys each account by the exact, case-sensitive `agent_id` and `profile_name` pair and retains a separate `account_label` from the newest sample. Each supplied field carries its own `observed_at_unix_us`. A newer sample replaces only the fields it supplies. An older sample can fill a field with older or missing evidence, and the first retained value wins a timestamp tie. Explicit null records unavailability at that time. Zero remains a value, reset timestamps are independent of percentages, and decimal strings retain the exact received text.

Every Hub starts with an empty snapshot and retains observations in memory for its lifetime. Hub startup attempts to delete the obsolete `agent-runner-hub.account-usage.v1` entry from persistent Hub storage without reading it. Live observations are accepted even if deletion fails. Transient Hubs have no persistent usage entry to clean up. Runner shutdown, restart, replacement, tab removal and selection changes leave the snapshot intact. `subscribe` and `getSnapshot` expose immutable, reactive account snapshots. `remove(agentId, profileName)` removes the account from memory. A later valid observation can register it again.

## Sidebar presentation

`SidebarGroupContainer` registers groups as they become visible. The first visible registration sits at the bottom, with later registrations above it. A group that becomes invisible releases its place and registers anew if it returns. When the visible set is empty, the container takes up no space. The management area is bounded separately from Runner navigation.

`SidebarGroup` supplies each group's heading and scrollable body, with optional summary content in the heading or outside the disclosure button. Each group retains its own disclosure state for its visible lifetime. Account Usage registers while at least one account is tracked, across Single Entry and Runner tab selections. Its content reads the Hub store and groups accounts by Provider identity, displaying each observation's `account_label`. The [restart group](runner_terminals.md#global-runner-restart) uses the same registration.

Five-hour and weekly quota rows show only available percentages, including zero and percentages without a known reset time. The bars are green above 40%, yellow above 20% through 40%, and red at 20% or below. Positive reset credit counts and account credit balances appear on separate rows. Balances retain the received decimal precision. Tooltips show the field observation time and, for quotas, the available reset time and any separately observed schedule time.

Once a known reset time passes, a percentage observed before that reset stays visible with an awaiting-update label until the retained observations establish a fresh value, remove the value, or supersede the reset schedule. The transition is driven by the Hub clock and requires no Provider request.

The account removal button is revealed on hover or keyboard focus and calls the store immediately. Removing a focused account moves focus to the group heading while accounts remain. Removing the last account hides the group and returns focus to navigation if the removal button was focused. A valid later observation registers the account and shows the group again.

## Source and checks

- [Native projection](../../src-tauri/src/desktop_terminal/account_usage.rs) and [Local Control event negotiation](../../src-tauri/src/desktop_terminal/events.rs). The [Windows authenticated pipe fixture](../../src-tauri/tests/control_handles.rs) exercises subscription, projection and notification delivery using a synthetic Runner peer.
- [Hub store](../../src/hub/HubAccountUsage.ts) and [session wiring](../../src/hub/RunnerSessions.ts). The [focused Chromium checks](../../tests/e2e/account-usage.mjs) exercise the production Hub with simulated native control notifications.
- [Shared management groups](../../src/hub/SidebarGroup.tsx), [Account Usage presentation](../../src/hub/AccountUsage.tsx) and [sidebar composition](../../src/hub/Sidebar.tsx). The [read-only native probe](../../tests/native/webdriver/runner-read-only.mjs) records group visibility and the rendered account count on the installed-Runner Hub without requesting usage data.
