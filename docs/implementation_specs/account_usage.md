# Hub account usage observations

## Delivery and lifetime

The Windows native Local Control client includes `account.usage.changed` from source `runner/account` in its authenticated subscription when the Runner advertises that topic. The native account usage projection forwards only the documented identity, label, timestamp and observation fields through the existing PTY control channel. Delivery starts with new observations. Reconnection and subscription repair resume future observations while preserving retained samples.

`Hub.tsx` creates one `HubAccountUsage` store and supplies its receiver to all Runner sessions, including inactive tabs, the hidden spare, restored sessions and restart replacements. The event's account identifies the observation even if the Runner's current selection has changed.

## Merge, restoration and removal

The store keys each account by the exact, case-sensitive `agent_id` and `profile_name` pair and retains a separate `account_label` from the newest sample. Each supplied field carries its own `observed_at_unix_us`. A newer sample replaces only the fields it supplies. An older sample can fill a field with older or missing evidence, and the first retained value wins a timestamp tie. Explicit null records unavailability at that time. Zero remains a value, reset timestamps are independent of percentages, and decimal strings retain the exact received text.

The store restores tracked accounts and field timestamps from the dedicated `agent-runner-hub.account-usage.v1` key in Hub origin-local storage at startup. Runner process shutdown, tab removal and selection changes do not remove tracked accounts. `subscribe` and `getSnapshot` expose immutable, reactive account snapshots. `remove(agentId, profileName)` removes the local record after successfully saving the remaining accounts. A later valid observation can register the account again.

## Source and checks

- [Native projection](../../src-tauri/src/desktop_terminal/account_usage.rs) and [Local Control event negotiation](../../src-tauri/src/desktop_terminal/events.rs). The [Windows authenticated pipe fixture](../../src-tauri/tests/control_handles.rs) exercises subscription, projection and notification delivery using a synthetic Runner peer.
- [Hub store](../../src/hub/HubAccountUsage.ts) and [session wiring](../../src/hub/RunnerSessions.ts). The [focused Chromium checks](../../tests/e2e/account-usage.mjs) exercise the production Hub with simulated native control notifications.
