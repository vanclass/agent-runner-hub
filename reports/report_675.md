# Session Report

## 1. Task Info
- Task Number: 675
- Task Title: Check Quick Settings across an installed Codex runtime update
- Task Title (KR): 설치된 Codex 런타임 업데이트 후 빠른 설정 확인
- Summary: Check whether restarting one Runner refreshes model choices in its tab and Single Entry while Hub stays open.
- Summary (KR): Hub를 유지한 채 Runner 하나를 재시작할 때 해당 탭과 단일 진입 화면의 모델 목록이 갱신되는지 확인한다.

## 2. Work Plan
- Reuse task 673 evidence and inspect the native isolation tools and supported runtime inventory.
- Compare authentic model lists under equivalent isolated conditions. If they differ, keep one Hub open through the update and Runner restart, checking both surfaces, another tab and existing selections.
- Preserve active sessions and settings. Fix only a demonstrated cause and rerun affected checks if changed. Record any missing installed evidence explicitly.

## 3. Work Summary
- Closed task 673’s installed-runtime evidence gap on Windows x64. The restarted tab and Single Entry gained five models in the same Hub. The other tab retained its original choices. No stale catalog or selection change occurred.
- Used the existing native probe, disposableInstallation, Runner’s managed updater and the installed Codex packages. The disposable Runner used a separate runtime store and settings. Its temporary account junction referenced the authenticated home without copying credentials. Only fixture-owned Hub and Runner sessions were exercised.
- No production or persistent test changes were needed. Both native probes released their resources. Removed the account reference, disposable installation and temporary probe output. The host active pin, Runner settings, preferences and account config.toml compared byte-for-byte equal.

## 4. Validation Evidence
- Hub d6c10d93f60a1b2e2ec4e811030347823472239f, Runner source 7b92db2935c7b709c995871659e5bb44ec925cf4. Used a background catalog675 case composed with nativeSuite from tools/native-probe/suite.mjs, readyInstalledHub, mountedRunner and HubActions. Checked the rendered WebView2 menus and authenticated configuration after catalog availability and loading completion. No catalog injection, physical desktop input or Hub relaunch.
- Runner validated the installed manifests, executable versions and isolated protocol compatibility for 24 packages. Authenticated startup rejected 0.147.0, 0.154.0 and 0.155.1 because they did not recognize windows.sandbox=mxc. Kept that setting. Runner’s load_app_server_model_catalog on the same account returned four visible models on 0.156.0 and nine on 0.177.3. The active version recheck matched. Probe manager shutdown confirmed process absence.
- Same-version control passed on the existing installation in a fresh Hub profile (PID 47876). Individual restart replaced session 1 with 3. The two tabs kept ten Codex choices including Latest, gpt-6.3-astra remained selected and Single Entry retained its combined menu.
- Installed transition passed in invocation f19e18fd-a408-41a7-8b8a-fd1b3eec1b2c. Hub PID 29968 before and after. The disposable store started on windows-x86_64-0.156.0. Both tabs and Single Entry showed Latest, gpt-6-astra, gpt-6-sol, gpt-6-luna and gpt-5.6-luna. Latest is a Runner choice. Single Entry also had its unset option.
- With both tabs open, update_managed_app_server_runtime requested exact 0.177.3. It reported selected, compatible, activation changed, restart required and no package download. Verified the new active pin. Used the first tab’s context-menu Restart, observed session 1 exit and session 3 become ready on the same tab 902085b6-0cc0-4ea4-ba2b-4d9c60ba3904 with no restart failures. Fixture process images included PID 25116 on 0.156.0 before, PID 18160 on 0.177.3 after and PID 17328 on 0.156.0 throughout.
- The replacement’s completed catalog and rendered Model menu had ten choices. New entries were gpt-6.3-astra, gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra and gpt-6.1-sol. None disappeared. Single Entry matched the entire ordered list after its unset option. The first completed menu was observed about 17.5 seconds after update confirmation, with Single Entry checked immediately afterward.
- The restarted Runner retained its full current settings and effective gpt-6-sol. Single Entry retained the explicitly selected gpt-6-astra. Tab 919020e0-162c-400f-b5f7-d426e7af393b remained session 0 with identical five choices, settings and selection. Both native cases passed with resourcesReleased=true.
- Reused report_673.md section 4 for simulated restart/reconnect coverage and focused Chromium regressions (272 cases and an overlapping 41-case run). Those results alone did not establish the installed transition. No implementation changed, so those checks were not rerun.

## 5. User Verification Message
- Verified the installed 0.156.0 to 0.177.3 update in one Windows Hub. Restarting one Runner refreshed its tab and Single Entry without changing selections or the other tab. No action is needed on your active installation.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"675","task_workload_id":"5d1f09af206d4dfdb13fc2401e3068ea"}
<!-- TASK_END_RUNTIME_METADATA_END -->
