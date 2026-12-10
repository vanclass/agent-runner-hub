# Runner session configuration

## Responsibility and entry points

`src-tauri/src/desktop_terminal/features.rs` registers the implemented native feature surface, while `session_config.rs` owns typed session configuration requests and sanitized responses. The existing `control.rs` owns authentication, exact wire identity, monotonic request IDs, FIFO correlation and completion. `control_windows.rs` continues to own private pipes and its nonblocking worker. `runner_feature` uses the existing Tauri window/session ownership check and returns native admission without waiting for a remote owner while holding a session mutex.

`RunnerControl` composes one `RunnerConfigService` per Runner session and feeds it native snapshots. The service retains authenticated observations and configuration inspections, and owns frontend drafts, plans, request completion and receipts. `RunnerOptionCatalogs` owns the reusable selectable options for the Hub lifetime. `RunnerQuickConfig` coordinates explicit Quick Settings changes and applies plans through the service. `RunnerConfigProvider` owns Provider requests and `RunnerConfigReservations` reconciles observed post-run settlements. `RunnerConfigConfirmation` owns the confirmation requirements, foreground interaction and continuation for these operations. AgentRunner's `SESSION_CONFIG.md` defines the API and retains settings mutation and consent authority.

Native capability discovery follows an authenticated completed observation. Only locally implemented feature/version/operation combinations are exposed. A native instance generation, together with the owning PTY session, fences frontend results without exposing process/session/connection wire identities or the private key. An unbound startup snapshot cannot establish that identity. Exited instances reject late publication; changing the selected tab never retargets a request.

Runner Quick Settings distinguishes missing inspection capability from an unfinished or failed catalog read. It uses the authenticated observation to display actual settings while catalog data supplies interactive choices.

## Requests, completion and bounded waiting

The typed feature wrapper selects `session_config` and adds the existing v1 authentication and identity envelope. Plan preserves omitted fields, explicit null cancellations and partial Model objects. A ready plan supplies the exact desired settings, revision and plan ID for Apply. A deferred confirmation plan supplies the same evidence for the advertised `session_config.confirm_reservation` continuation. The original request stays outstanding while the foreground interaction handles the user's decision. Options revision evidence belongs to catalog reads.

Explicit request kinds separate observe, command, reference, image and feature completions. Configuration results cannot become observations or change observation freshness. Admission distinguishes local validation/encoding failure, submission with unconfirmed Runner admission, queued admission and pre-admission rejection. Only a matching completed result supplies owner evidence. Pending interaction remains Runner-terminal-owned. The [quick settings continuation](runner_terminals.md#structured-foreground-interactions) can respond to an advertised owner through authenticated Local Control.

The native worker continues reading and writing while remote owners work. Each Runner has its own worker, and frontend waits consume snapshots rather than blocking the worker or a shared mutex. Same-session requests retain Runner FIFO ordering. Queued does not establish configuration processing or work start; canonical work start evidence belongs to the separate work feature.

Completion deadlines are request-specific and apply to the FIFO head. Followers receive their own waiting interval when the preceding request settles, so an ordinary reference/image/observe cannot expire solely because a valid configuration request is ahead of it. The bounded limits are owned in `session_config.rs`; they account for Runner's paged model RPCs, policy checks and repeated apply validation. Existing terminal-owned pending interaction remains exempt from the normal completion deadline. A separate bounded frontend delivery grace classifies missing receipts without replay.

Native tracks frame byte positions: an untouched outgoing feature frame is provably not sent; partial/full transmission without a definitive response remains unknown. EOF, timeout and connection loss preserve that distinction and all already-completed receipts. No uncertain apply is automatically repeated, reassigned or inferred successful from coincidentally equal current values.

## Explicit Test Runner acceptance

`session_config.inspect` accepts a read-only request with `execution_context: "test"` and an explicit `agent_id`. The authenticated capability must advertise both `test_account_selection` and the requested ID in `test_account_providers`. This request has no account or pagination fields. The reply must identify the requested Provider and its exact configured test profile. The native adapter checks `codex_home` for Codex or `claude_config_dir` for Claude against the canonical `local/profiles/<agent_id>/accounts/<profile_name>` directory under the opened installation. It rejects aliases, traversal, missing paths, unavailable authentication and unrelated installations. The authenticated transport binds the response to the existing wire session.

`RunnerConfigService.selectTestAccount(provider)` returns the qualified account and its location evidence for the exact PTY/session generation and installation. Discovery leaves drafts, preferences, current settings and work untouched. Failures retain the Runner diagnostic and direct the operator to **Settings > Test settings** in that installation.

The explicit native work-acceptance caller is `work_acceptance.rs::public_work_identity_receipts_status_and_exact_owned_shutdown`. Its owned first session uses `session_config_acceptance.rs::configure_test_session`: test selection, destination-account catalog, ordinary plan/apply, completed committed receipts, fresh effective identity and unchanged test home/root must precede its single submission. The second independent session remains untouched. These acceptance-only consumers introduce no ordinary-tab account mode or saved preference. Installed discovery exercises read-only test selection separately; a missing authenticated profile blocks model acceptance before submission. Fixture and transport success never establish genuine image delivery.

## Verified candidate catalogs

`runnerConfigContract.ts` validates the typed projections and page invariants. Each collection starts at offset zero and captures native instance identity, requested account, returned catalog account, revision, options_revision and totals. Guarded continuation sends the first options token unchanged and requires the exact next offset, expected page lengths/progress, stable Run Modes, matching evidence/totals/account and unique stable candidate identities.

Candidates remain private until the entire collection passes pagination and identity checks. Hub takes the effective Provider from authenticated `selection.agent_id` and reconciles it with Session Configuration. In ordinary configuration, Account choices match the effective Provider and model choices come from the exact catalog Account. An unavailable model catalog can still supply independent Target and Run Mode choices. For immediate Account changes, Hub reads the destination profile's options when the user needs to choose a compatible model.

While a Provider reservation exists, the inspection's Account inventory belongs to `reserved_provider` and its model options belong to `model_options_account`. Hub caches each under its own Provider or Account identity. Registration or replacement to a Provider with Accounts refreshes the destination inventory through ordinary inspection. The Account menu reuses that inventory through dependent selection and clearing. The observed transition refreshes options for the newly effective Account. These reads use the existing observation and cache mechanisms.

An effective Provider transition invalidates the previous actual settings and pending plan. In-flight reads and plans from the previous Provider cannot publish current data after the transition, including when the session returns to the original Provider. Completed option catalogs remain available for their original Provider and account. Apply receipts retain their exact request identity. Configured delivery retains the verified settings and Provider identity from the destination configuration transaction through attachment preflight. It obtains an observation for a Provider transition only when the applicable Provider view is missing.

A new Runner can return a complete catalog with Target unset. The available choices and the current binding are independent.

Native and frontend admission require options_revision capability support and a valid options digest on every inspection page, including a complete single page. Incomplete/unverifiable selections remain disabled. Missing or unsupported session configuration does not disable supported authenticated commands, references or images; terminal logs remain read-only.

`session_config.catalog` v1 reads Provider-qualified Accounts or Models for exact Provider and profile names. Background preparation discovers each read kind through `destination_catalogs` on any authenticated Runner, including a standby. Continuation repeats the selector with the first page's options revision and exact next offset. Completed collections replace their applicable lists. Validated verification pages can contribute observed rows while a conflicting or incomplete list still needs a complete read for Runner-tab use. Older Runners contribute through applicable current-Provider inspection.

## Draft, plan and apply

Actual configured settings, effective execution settings, next execution settings, and saved Hub requests have separate lifetimes. Runner validates account, model, reasoning, tier, Target and Direct Root changes through its existing configuration contract.

The Runner-tab Root popover accepts typed or pasted paths and uses the native directory picker. Direct modes require an explicit Root. Draft replacement, tab unmount, competing settings operations and native session end invalidate an outstanding picker result.

Planning is read-only. Apply sends the exact desired values, revision and plan ID from Runner's ready plan. Runner checks live applicability and owns each commit. Hub uses the completed receipt and existing authenticated observation events for results and display. Uncertain operations are never replayed.

Completed receipts preserve ordered per-setting outcomes and earlier successes in partial applications. Immediate successes include committed values. Account reservation successes include the nullable reserved identity and a change flag. A late authoritative receipt can settle a timeout only for its exact request in the same native session.

## Preferences and Single Entry boundary

Single Entry snapshots explicitly configured values with the instruction. A qualified Account or Model carries its Provider identity. Reasoning and Fast picks carry only their own values. After assignment, Single Entry sends the explicit changes through Runner's independent settings contract and verifies the result before work admission. Runner resolves omitted fields and decides compatibility. Legacy values outside the Single Entry execution record carry no submission authority.

Runner also validates the retained model and tier when changing only an Account. If they are incompatible with the chosen Account, select compatible advertised model settings for that Account before submitting.

Standby promotion and eligible idle reuse filter candidates by the requested Provider and mode before reserving the session. Fresh launch begins with Runner startup settings. Single Entry uses its reservation token to invoke the same immediate Provider selection and revision-bound configuration operations used by Runner tabs.

The assignment holds the configuration lock through immediate Provider selection, plan/apply, and verification. Explicit settings must match authenticated observations before references are admitted. A selected Target is applied by its Runner catalog ID through the same plan/apply path. Task and Issue Run text, including mandatory Target metadata, goes to Runner unchanged. Runner owns metadata validation and can reject a mismatch with the configured Target. Configuration confirmation, partial application, unknown outcomes and verification mismatches keep the instruction recoverable and unsent. Runner owns consent and any Direct Root preference commit. Commands and Brief keep their existing delivery paths.

The [Windows Single Entry settings probes](../../tools/native-probe/README.md#actual-hub-cases-and-explicit-selection) check the exact assigned session, its captured settings and its completed apply receipt before work dispatch. They exercise fresh launch with a mode-ineligible standby and promotion of the observed standby. Task Run uses a disposable report-only Target with local Git settlement and checks that notification delivery is contained before dispatch. The separate `single-entry-work` case covers idle reuse.

## Restoring saved Runner tabs

[`RunnerSelectionBindings`](../../src/hub/RunnerSelectionBindings.ts) attaches saved selections to registered tabs and schedules pending restoration. Initial Hub startup gives each automatically opened saved tab one opportunity to restore its non-Target requests, provided the tab has no retained workload reference. This opportunity belongs to the first process and connection. Runner launch outside that startup pass, reconnect, replacement, promotion and work submission carry no restoration authority. Explicit work or configuration supersedes pending startup restoration.

`RunnerConfigRestoration` uses `RunnerConfigProvider` for the saved Provider, then plans only changed non-Target settings against the authenticated state. `HubSelections` saves confirmed explicit non-Target choices. Legacy saved Target fields are ignored. Fresh Runner observations supply the Target display, including unset after automatic release. They update workspace observations independently of configuration preferences.

Retained workload recovery uses the exact reference through Runner's recovery operations. Runner restores and reports the resulting mode and context. Mode-only history supplies no configuration request. The same-session identity and attachment preparation boundaries still apply to instruction delivery.

The browser cases in `tests/e2e/runner-quick-settings.mjs` cover startup, reconnect, Target release, unchanged submission and explicit settings. The installed-Runner case `runner-task-target-release` exercises consecutive Task Runs on one tab with session reuse disabled.

## UI and evidence destinations

### Runner quick settings

Both surfaces use [QuickSettings.tsx](../../src/hub/QuickSettings.tsx) for all seven menus, including choice composition, identity, order, status, keyboard interaction, and layout. A selected Provider scopes Accounts. The applicable Provider and Account scope Models. The shared menu shows each Provider-qualified Model once and displays each applicable Reasoning or Fast value once. With unspecified settings, the menus use applicable collected choices and remain independently openable.

[RunnerQuickSettings.tsx](../../src/hub/RunnerQuickSettings.tsx) binds all seven controls to the observed session and delegates explicit changes to [RunnerQuickConfig.ts](../../src/hub/RunnerQuickConfig.ts) and confirmation to [RunnerConfigConfirmation.ts](../../src/hub/RunnerConfigConfirmation.ts). Its proportional row scrolls at narrow widths.

[SingleEntryQuickSettings.tsx](../../src/hub/SingleEntryQuickSettings.tsx) binds the shared controls to [Single Entry preferences](hub_preferences.md#single-entry-boundary-and-reuse) and offers actions to clear its own preconfigured values.

Both surfaces show Provider graphics in the Provider menu and account avatars in the Account menu. Avatars open the [shared appearance editor](hub_preferences.md#account-avatars) independently of account selection. A text description identifies the Provider when choices span Providers.

Quick Settings popovers open below the trigger when its center is above the visible window midpoint and above it at or below the midpoint. An open popover follows row movement as the composer or window changes size. The panel fits horizontally and scrolls within the available height. Arrow keys and Home or End move between enabled choices. Enter or Space activates the focused button. Escape and completed selections return focus to the trigger.

`RunnerControl` starts background preparation from authenticated ready observations, including pooled sessions. `RunnerOptionCatalogs` retains all reusable choices for the matching installation for the life of the Hub. Account options are scoped by Provider and model options by the exact Provider and account. Reasoning and service tiers belong to each advertised model. Single Entry reads inventory through a read-only projection wired by `RunnerSessions`. Runner tabs obtain current settings, reservations and action availability through their session configuration owner.

Startup prepares catalogs for observed connected identities, applicable saved accounts and advertised destinations where supported. Read-only `session_config.providers` can enumerate Provider choices even from None. Ordinary `session_config.inspect` supplies paged accounts and accepts a qualified account for its model, reasoning and tier catalogs. Pages share an options revision and equivalent Hub requests share one collection.

Ordinary inspection derives the Account inventory from the connected Provider or an existing Provider reservation. A reservation can expose destination Accounts, but inspection with an explicit account suppresses model options while reserved. The test-context form of inspection returns one verified Test account, with no catalog pagination. A cold Provider therefore needs a Runner-owned authenticated, read-only catalog capability that can page complete Accounts for an explicit Provider and Models for its exact account, including reasoning and tiers, without selecting or reserving that Provider on a session.

Both surfaces use the same read-only projection from the Hub inventory. Collected options stay available during work and after the originating Runner exits. Opening menus and editing Single Entry preferences do not request additional catalogs. An observation that account setup finished permits a new load if the model catalog was unavailable.

The existing observation cycle defers optional reads while foreground work competes and admits at most one background request at a time. A required equivalent lookup can join the active read. A request already admitted to Runner retains its FIFO position. Background reads leave the foreground draft, plan, progress and receipt reconciliation alone.

All seven Runner controls open when the connection is ready. The Hub serializes explicit plan and mutation requests for the exact connection generation so dependent edits use the preceding result. Workload state, composer submission state, and unrelated unresolved commands do not gate configuration delivery in the Hub. Runner owns admission and its transport retains request FIFO. Outstanding Runner-owned configuration consent and uncertain mutations are handled through their original receipt and interaction.

Model, Reasoning and Fast submit only the selected field. A reserved Provider or Account scopes tuning choices to the destination inventory. Runner resolves defaults and compatibility. The row distinguishes frozen execution settings, configured next-execution values and pending reservations. Reservation receipts register, replace or cancel intent. Completed post-Run settlement and observed committed values drive preference updates.

The location menu offers registered Targets and the Direct Root form independently of the current Run Mode. Single Entry retains both values across Run Mode and other unrelated edits. A pending Runner Target, Root or Run Mode change can be cancelled with its explicit null value.

Choosing unset invokes Runner's `/clear` through the [foreground interaction owner](runner_terminals.md#structured-foreground-interactions). Runner controls admission, confirmation and release. Reselecting confirmed unset sends no command.

The Provider menu uses Runner's immediate and reservation availability. Explicit edits use `select_provider` for immediate selection or `reserve_provider` for deferred selection. A Provider reservation can retain the existing destination, replace it or cancel when the user chooses the effective Provider. The nullable destination distinguishes no reservation from a reservation for the literal Provider ID `none`. Provider consent continues through `/provider`. Startup restoration uses immediate selection, and Single Entry uses its saved Provider for allocation.

The Account menu heading stays “Account” in English and “계정” in Korean. The Provider and Account menus mark reserved rows with a clock and localized warning-colored label. The Account menu uses Runner's destination inventory while a Provider reservation exists. Choosing a dependent Account, or clearing it, uses ordinary Account plan/apply. Consent for future Account release continues through `/queue`. Runner owns acceptance, retention, replacement, cascading cancellation and settlement. Effective settings and saved selection identity remain on the executing Provider until the committed observation arrives.

Runner output presents the account and Provider reservation changes and other configuration results that their owners publish. Quick Settings shows effective values, pending reservations and next-execution values. Structured confirmation, selection, continuation and response controls remain with Quick Settings.

Configuration receipt and settlement diagnostics use the [tab status cards](runner_terminals.md). The aggregate apply disposition is evaluated separately from setting receipts. A partial apply, unsent request or unconfirmed effect retains the applicable Hub guidance even when Runner published an individual setting result. Settlements correlate by run and action ID. A later publication update can retire the matching failed-settlement card while independent uncertainty remains visible. Runner-tab Hub Activity clears once processing and option loading end.

The targeted browser cases live in `tests/e2e/runner-quick-settings.mjs` and `tests/e2e/session-config-ui.mjs`. The Windows `quick-settings` probe exercises the installed Runner contract through the Hub window. `task-settings-reservation` exercises explicit setting receipts before, during and after work on the same tab. It compares frozen settings against ordered next-execution changes, registers Target and Run Mode reservations, replaces and cancels a pending Run Mode, and matches settlement with Hub markers and tab preferences. A second Pure Direct execution in an owned root exercises declined and accepted Runner consent. The probe needs an isolated Runner without settlement notifications. `quick-settings-work` separately exercises the Pure Direct path with a preconfigured fixture Root and an unchanged shared Direct Root preference.

The `issue-settings-reservation` probe uses the disposable IssueRun producer and its scripted App Server peer. The native Hub and authenticated Runner channel handle the settings operations while the fixture owns workload and publication effects.
The one-line `HubActivity` region below the composer retains the shared responsive inset and clears on idle. Runner tabs use it for transient progress. Single Entry retains its own feedback through `SingleEntry.detail`. Assigned Runner tabs use their terminal output and upper cards.

The configuration service retains late authoritative receipts for the original identity. Its processing and readback preserve uncertain mutation outcomes for the user's next decision. An applied Run Mode receipt can still require independent guidance when the committed mode differs from the request or cannot be confirmed. Quick Settings reports that guidance and pre-dispatch failures through the initiating tab's cards.

The English and Korean catalogs cover selectors, activity, errors and accessibility. The Quick Settings row and activity footer use the existing Light and Black themes. The header menus expose installation, language, theme and keyboard shortcuts through [Hub preferences](hub_preferences.md#independent-preference-storage).

The English and Korean catalogs cover selectors, activity, errors and accessibility. The Quick Settings row and activity footer use the existing Light and Black themes. The header menus expose installation, language, theme and keyboard shortcuts through [Hub preferences](hub_preferences.md#independent-preference-storage).

- `session_config_tests.rs`: capability/version/guard validation, request encoding, completion classification, correlation, bounded waits and transmission uncertainty; existing command/reference/image suites remain independent regression checks.
- `control_tests.rs` and `tests/e2e/hub-selection-ui.mjs`: independent Provider observation decoding, display, and refresh through controlled native and browser fixtures.
- `tests/native/webdriver/provider-switch.mjs`: the explicit `provider-switch` probe uses the configured Windows Runner and a fresh Hub profile. It drives `/provider` in one retained tab, records the rendered choices alongside authenticated observations, checks another tab, and sends a read-only command through Single Entry's pool promotion path. The separately selected `provider-work` probe uses the destination Providers' configured test accounts and supplies its own temporary Pure Direct directory through Hub's Root field. It requires a native plan that leaves the saved Direct Root preference unchanged before sending work.
- `session_config_acceptance.rs`: explicit Windows installed-public-Runner discovery, Provider-qualified catalog and test-account reads, retained and fresh session observations, and isolated API/receipt/stale-evidence/cleanup checks through the production native client. The existing native acceptance prerequisites and explicit selectors apply.
- `session-config-ui.mjs`: fixture-backed reservation markers, destination Accounts, cascading cancellation, explicit null clearing and preference publication after settlement. The `provider-reservation` native case exercises the shared Quick Settings on the configured installation and requires a live eligible Turn.
- `work_acceptance.rs`: installed Test Runner configuration before one submission, independent ordinary session and exact owned shutdown. Optional `HUB_TEST_RUNNER_INSTRUCTION` supplies the image acceptance prompt; completed work must yield a verified native PNG, separately from transport admission.
- `tests/e2e/test-account-selection.spec.mjs`: read-only test selection, actionable prerequisite failures, identity/root fencing and selected-account configuration before one ordinary work submission, using synthetic responses.
- `tests/e2e/session-config.spec.mjs` and `session-config-delivery.spec.mjs`: shared startup and overlapping collections, guarded pagination, destination accounts, plans, failure outcomes, identity fencing, defaults and late delivery.
- `tests/e2e/runner-quick-settings.mjs`, registered by `runners.spec.mjs`, covers the shared layout, independent requests, Provider and account catalog loading, cache reuse, confirmation and restoration.
- `tests/e2e/session-config-ui.mjs`, registered by `runners.spec.mjs`: exact tab submission, configuration-before-work, no-op verification, failure/draft retention, late start, foreground replies and reference preflight through simulated native APIs.
- `tests/e2e/task-panel.mjs`, registered by `runners.spec.mjs`: geometry, scrolling, keyboard collapse, narrow overlays, retained unsupported defaults/Fast, per-tab selections and absence of exposed command/Apply controls.

Synthetic catalogs and pipe/browser fixtures do not establish external Provider authentication or real destination-account catalog acceptance. Native public-process/transport evidence, actual provider evidence, packaged-product evidence and macOS acceptance are separate claims. macOS Runner launch restrictions remain unchanged; no paid macOS workflow is implied.
