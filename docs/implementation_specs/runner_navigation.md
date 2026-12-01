# Runner navigation presentation

## Ownership and storage

`src/hub/RunnerNavigation.ts` owns execution-mode history, per-tab display affinity and display-order operations. `Hub.tsx` composes one domain projection for Sidebar, numbered/adjacent shortcuts and selection after removal. `Sidebar.tsx` owns only transient drag input and insertion feedback. Native sessions, settings, drafts, unread state and work/recovery authority remain with their existing owners.

`RunnerWorkspace.ts` validates and serializes the optional presentation subrecord in its existing v1 envelope. It retains mode names, UUID display order and mode affinities for retained tabs, including well-formed unsupported mode names. Unknown names survive save without granting executable support. Known domains still restore, and a tab with unsupported affinity uses the Task Run presentation fallback. Creation order remains the stable naming/restoration identity. Missing or malformed navigation metadata loads empty while valid tab records restore. Malformed navigation produces a warning and a subsequent successful save writes valid metadata. Atomic save failure preserves the committed record and its warning and retry behavior. No work identity, generation, terminal data, credentials, draft or completion outcome is persisted.

View → Domain display saves the independent unified/by-mode choice through `HubPreferences.update`; absent v1 choices use unified display. Preference failure and concurrent-write protection remain under [Hub preferences](hub_preferences.md#independent-preference-storage).

## Execution history and domain affinity

`RunnerSessions` forwards already authenticated, validated `RunnerWork` observations. Only confirmed starts contribute modes; current settings, requested selections, admission-only/rejected/unsent or conflicting observations do not. `RunnerWork` owns start confirmation independently of completion uncertainty: an admitted positive start still contributes history and current-presentation affinity when its outcome is unknown, without becoming success or reusable idle work. Both API and terminal origins use the same boundary. Observed modes accumulate without claiming that Runner can restore every previous process's work inventory.

Global history may consume retained and hidden observations. Tab affinity consumes only `presentedAttempts`, so an update to an earlier presentation cannot assign that attempt to a promoted UUID. A confirmed Hub configuration change takes precedence over starts already observed for the tab. A newer confirmed start for the current work owner can update affinity. A fresh process with no new start retains saved affinity.

Unified display always exposes one Runner domain and its add control. By-mode display groups visible tabs by supported affinity, using the common `runModeLabel` mapping and original protocol IDs. A domain's header and plus disappear when its final tab leaves, even when saved history contains that mode. With zero tabs, Single Entry and global Runner management remain available. A tab without supported affinity falls back to Task Run.

Domain-local add uses the usual fresh, retired or spare allocation and configures the newly presented UUID through the authenticated Quick Settings path once its session is ready. The tab uses its confirmed placement while the change is pending. If the Root picker is dismissed or Runner declines the change, the new tab remains available in its confirmed mode. Creation sends no work submission.

For a Single Entry work submission with a supported captured Run Mode, a fresh, promoted spare or reused retired Runner receives provisional placement before its new UUID is published. That placement takes precedence in the sidebar through configuration and work preparation. RunnerNavigation keeps it out of saved affinities, same-mode reuse eligibility and confirmed execution history. When the assignment settles, placement reconciles to the verified mode from the existing configuration or observation flow. Without verified mode evidence, normal affinity and fallback rules apply. A visible Runner selected for reuse keeps the ordinary affinity rules.

A confirmed Run Mode edit in Quick Settings updates that UUID's affinity with its saved settings. The same selected UUID can appear in a previously absent domain. The session, terminal, composer draft and work remain with the tab. Rejected edits and passive options refreshes do not move it.

A direct Runner session configuration change can reconcile the tab's saved request through authenticated observation. Existing affinity stays in its display domain until an explicit Hub mode change or a confirmed start updates it. See [Runner session configuration](runner_session_config.md#restoring-saved-runner-tabs).

## Ordering and interaction

Sidebar tracks a primary mouse press on a Runner tab with Pointer Events and pointer capture. Motion past the drag threshold starts the drag. Hit testing uses viewport coordinates to find the Runner list under the pointer and the next row midpoint. An eligible target shows a move cursor and an insertion line before that row or at the list end. Other targets show a prohibited cursor and clear the line. Sidebar checks the release point again before dispatch and suppresses the gesture's click. Escape, pointer cancellation, lost capture, and changes to captured membership or order clear the gesture and feedback. Tauri continues to handle external file drops through its native drop target.

RunnerNavigation verifies the captured UUID lists against the current source and destination membership and order, then checks the insertion anchor. Within one domain, including unified display, a drop writes only the presentation order regardless of Runner activity. Shortcuts and selection after removal use the same flattened order.

Between visible run-mode domains, RunnerSessions accepts only an idle Runner eligible for [Quick Settings configuration](runner_session_config.md#runner-quick-settings). It changes the exact dragged UUID, even when a different tab is selected. RunnerNavigation commits insertion after the authenticated mode confirmation, using the current order and the destination anchor if still present. The selected peer keeps its settings and selection. The last tab leaving a domain removes that section.

Rejection, cancellation and stale captures before dispatch clear the insertion feedback without applying the drop. Runner-required confirmation remains on the affected tab in Quick Settings. After completing the Runner-owned interaction, the user can retry the drop. A successful move retains the UUID, selection, session, terminal, work and composer draft. Workspace and preferences restore confirmed placement, order and settings through their existing v1 records. Dragging sends no work submission.

Management remains right-aligned, and by-mode display omits the generic Runner heading/count. The domain add button follows the last row and is available in an empty unified domain. It shares the Runner rows' 36px height, width, horizontal alignment and 6px radius. The centered 22px plus uses the existing Light and Black colors and hover styling. Domain spacing is unchanged.

The Runner tab hover tooltip displays the complete current name, including after rename or visual truncation. The status marker inherits that tooltip and retains its accessible status label. Rename, close and unread state retain their existing controls and labels.

## Evidence destinations and limits

`tests/e2e/navigation.spec.mjs` exercises production navigation/work and persistence contracts, delayed presentation updates, v1 compatibility, malformed metadata, write failure and stale source or destination captures. `tests/e2e/runner-navigation.mjs`, registered by `runners.spec.mjs`, exercises production Hub/Sidebar with Chromium mouse input and synthetic native responses. It covers both insertion paths, active and idle Runner eligibility, selected and unselected moves, cancellation, settings and ownership guards, reload, shortcuts, domain-local allocation and English/Korean Light/Black layouts. The Windows Tauri background workspace probe uses scripted pointer events for integration. Physical mouse verification uses the existing [focus-required native case boundary](native_automation.md#reusable-environment-and-cases). `runner-promotion.mjs` covers new-UUID attribution after hidden reuse.

`tests/e2e/single-entry-work.mjs` observes the rendered domain from promotion of an Issue Run spare through Task Run configuration, work preparation and confirmed start, and covers configuration rejection. `tests/e2e/runner-navigation.mjs` checks fresh and retired allocation publication. `tests/e2e/hub.spec.mjs` checks the full tooltip name over the status marker before and after renaming.
