# Runner navigation presentation

## Ownership and storage

`src/hub/RunnerNavigation.ts` owns execution-mode history, per-tab display affinity and display-order operations. `Hub.tsx` composes one domain projection for Sidebar, numbered/adjacent shortcuts and selection after removal. `Sidebar.tsx` owns only transient drag input and insertion feedback. Native sessions, settings, drafts, unread state and work/recovery authority remain with their existing owners.

`RunnerWorkspace.ts` validates and serializes the optional presentation subrecord in its existing v1 envelope. It retains execution history, UUID display order, confirmed mode affinities and optional requested placements for retained tabs. Well-formed unsupported affinity names survive save without granting executable support. Requested placement accepts supported domain names and restores independently of affinity. Creation order controls restoration order and serves as the display-order fallback. UUIDs identify tabs, and [automatic labels](runner_terminals.md#session-lifetime-and-identity) follow a separate Hub-local sequence. Missing or malformed navigation metadata loads empty while valid tab records restore. Malformed navigation produces a warning and a subsequent successful save writes valid metadata. Atomic save failure preserves the committed record and its warning and retry behavior. Work identity, generation, terminal data, credentials, drafts and configuration outcomes stay outside this record.

View → Domain display saves the independent unified/by-mode choice through `HubPreferences.update`; absent v1 choices use unified display. Preference failure and concurrent-write protection remain under [Hub preferences](hub_preferences.md#independent-preference-storage).

## Execution history and domain affinity

`RunnerSessions` forwards already authenticated, validated `RunnerWork` observations. Only confirmed starts contribute modes; current settings, requested selections, admission-only/rejected/unsent or conflicting observations do not. `RunnerWork` owns start confirmation independently of completion uncertainty: an admitted positive start still contributes history and current-presentation affinity when its outcome is unknown, without becoming success or reusable idle work. Both API and terminal origins use the same boundary. Observed modes accumulate without claiming that Runner can restore every previous process's work inventory.

Global history may consume retained and hidden observations. Tab affinity consumes only `presentedAttempts`, so an update to an earlier presentation cannot assign that attempt to a promoted UUID. A confirmed Hub configuration change takes precedence over starts already observed for the tab. A newer confirmed start for the current work owner can update affinity. A fresh process with no new start retains saved affinity.

Single Entry is the first Sidebar navigation item. Unified display always exposes one domain. By-mode display groups visible tabs by requested placement, provisional placement, then supported affinity, using the common `runModeLabel` mapping and original protocol IDs. A mode domain's header and plus disappear when its final tab leaves, even when saved history contains that mode. With zero tabs, Single Entry and the [global restart action](runner_terminals.md#global-runner-restart) in the Runner menu remain available after installation is verified. Tabs with no applicable placement or affinity fall back to Task Run.

Domain-local Add publishes and selects a distinct tab in the clicked domain. Requested placement survives workspace reload and affects sidebar grouping only. A later explicit Quick Settings mode change or a newer confirmed Work start supersedes it. Confirmed affinity remains separate for reuse, and confirmed work starts populate execution history.

Single Entry may provisionally place a new or promoted Runner in the requested mode while assignment settles. Placement reconciles to the authenticated mode and remains separate from reuse eligibility and work history.

[Workload Management Recover and Reissue](workload_management.md#selected-actions) use the same provisional placement for a supported mode identified by the exact delivery. A fresh or promoted IssueRun destination appears under Issue Run from its first publication. RunnerSessions settles placement on the UUID that still owns the reservation. The action flow matches the original receipt to the destination connection, generation and candidate. An authenticated adoption or a verified distinct Reissue allocation confirms the mode over any earlier affinity. A Direct reference can identify either Direct Run or Pure Direct Run. Direct recovery can confirm the reported mode through the authenticated native successor.

An action with no matching mode proof retires its provisional placement and returns the tab to the ordinary projection. Navigation affinity, execution history and the operation result each consume their own evidence.

A confirmed Run Mode edit in Quick Settings updates that UUID's affinity with its saved settings. The same selected UUID can appear in a previously absent domain. The session, terminal, composer draft and work remain with the tab. Rejected edits and passive options refreshes do not move it.

Observed settings update the tab's actual display. Affinity follows confirmed Hub mode choices and confirmed starts. See [Runner session configuration](runner_session_config.md#restoring-saved-runner-tabs).

## Ordering and interaction

Sidebar tracks a primary mouse press on the Runner tab's selection control with Pointer Events and pointer capture. At the drag threshold, a floating preview follows the pointer with the tab's Provider, avatar, status, name and unread indicator when available. The source row goes vacant while retaining capture. In the same list, neighboring rows slide into the vacated space as a single tab-sized insertion space moves to the prospective position. Across eligible lists, the source stays subdued while the destination opens space before a row or at the end. The preview and insertion space ignore pointer input.

Hit testing uses the displayed list bounds, including scroll, the destination's added padding and the resulting shift of later lists. Same-list reordering uses the preview's vertical center, accounting for where the tab was grabbed. Sidebar resolves the nearest insertion slot from captured rows with the source row removed. The insertion space snaps to that slot as soon as it changes, while neighboring rows slide. Moving up, down or reversing uses the same slot boundaries, independent of animated row positions. Cross-domain hit testing uses the pointer and captured row midpoints with the settled offsets for any open destination slot.

An eligible position shows the move cursor. An ineligible position clears the insertion space and shows the prohibited cursor. Sidebar commits the indicated anchor when the mouse is released at the last resolved point and applies the same hit test if the release point changed. RunnerSessions rechecks eligibility for the released cross-domain drop and reports a blocked move on the dragged tab. Sidebar suppresses the gesture's click. Release, Escape, pointer cancellation, lost capture, window blur, and changes to captured membership or order clear the preview, insertion space and row displacement. Tauri continues to handle external file drops through its native drop target.

RunnerNavigation verifies the captured UUID lists against the current source and destination membership and order, then checks the insertion anchor. Within one domain, including unified display, a drop writes only the presentation order regardless of Runner activity. Shortcuts and selection after removal use the same flattened order.

A cross-domain drop updates only the dragged tab's requested placement and order. The tab retains its UUID, session, terminal, work and composer draft. The selected peer retains selection. When the last tab leaves a domain its section disappears.

## Evidence destinations and limits

`tests/e2e/navigation.spec.mjs` exercises production navigation/work and persistence contracts, delayed presentation updates, v1 compatibility, malformed metadata, write failure and stale source or destination captures. `tests/e2e/runner-navigation.mjs`, registered by `runners.spec.mjs`, exercises production Hub/Sidebar with Chromium mouse input and synthetic native responses. It checks the preview, row-sized insertion space, displacement and anchor stability during upward, downward and end-of-list moves. It also covers active and idle Runner eligibility, selected and unselected moves, cancellation, settings and ownership guards, reload, shortcuts, domain-local allocation and English/Korean Light/Black layouts. The Windows Tauri background workspace probe uses scripted pointer events for integration. Physical mouse verification uses the existing [focus-required native case boundary](native_automation.md#reusable-environment-and-cases). `runner-promotion.mjs` covers new-UUID attribution after hidden reuse.

`tests/e2e/runner-navigation.mjs` checks domain Add, drag placement, confirmed history and receipt-scoped Workload Management placement. `tests/native/webdriver/workload-management.mjs` checks the destination tab and receipt with the installed Runner.
