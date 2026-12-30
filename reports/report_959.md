# Task Report

## Task Info
- Task Number: 959
- Task Title: Verify Godot build and deployment settings in both orders
- Task Title (KR): Hub에서 빌드 설정과 데이터 배포의 양방향 조작 검증
- Summary: Windows Hub managed export templates and retained build, editor and deployment choices through Review in either order. Discard reopened clean Settings.
- Summary (KR): Windows Hub에서 내보내기 템플릿을 관리하고 두 조작 순서 모두에서 빌드, 에디터 연동, 배포 설정이 검토 화면까지 유지됨을 확인했다. 변경을 폐기하고 다시 열면 원래 설정이 표시됐다.

## Purpose
기존 Windows 창에서는 빌드 옵션 조회를 검토 뒤로 미뤄야 배포 설정을 검토할 수 있었다. 보완된 Runner와 Hub를 연결해 어느 순서로 조작해도 화면과 실제 초안이 일치하는지 확인하고 템플릿과 에디터 연동을 포함한 네 기능의 검증을 마친다.

## Work
- For ir-192 H2, I compared AgentRunnerHub 7e4ea056919cef74a8e948eca41fa04cc0231f2c with unpublished H2 bdd56c608fdff313e88dc7508ad9eec137c66894. I reapplied the verified changes without importing report 958. This Candidate preserves the six ir-192 publications and later changes, including portable P1 resolution and the separate E3 and B2 corrections. Runner assigns the new revision after handoff.
- The H1 window (e61c13f519fe6aa61974f3fec9cd0da257331ee4) showed only template status. In src/hub/GodotManagement.tsx and useGodot.ts I used the selected engine’s version, destination, status and permitted operation. Only a matching key enables the offered action. The existing confirmation returns Runner’s decision data intact. I restored the static labels in src/hub/locales/en.json and ko.json.
- I checked AgentRunnerHub’s PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. The existing inventory supplies the template action without another lookup. ProjectSettingsView already handles the Godot module, deployment and editor choices. I kept its draft, native request adapter, Apply and error handling intact.
- The previous H2 probe delayed action discovery until after Review. H2-S corrected pending input and Review eligibility in Runner. I extended tests/native/webdriver/project-godot.mjs to exercise both orders before Review and compare the window with fresh Runner responses. project-management-fixture.py isolates roaming data. tools/native-probe/README.md describes the two runs.
- The existing docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md links the window, request owner and Windows test to project_management.md. I updated that feature specification for template ownership and draft behavior and kept operator steps in docs/godot_engines.md.

## Validation
- Invocation 4770822642f243f98cc64123936dc5fa retains the logs. npm.cmd ci and npm.cmd run build passed (build.log, chunk size warning). npm.cmd run test:e2e -- project-management.spec.mjs --grep Godot passed three simulated Chromium cases (chromium.log).
- npm.cmd run test:i18n failed one of four tests. The checkCatalogs baseline and inspectCatalogs result have identical ordered lists of 45 diagnostics, including existing dynamic Godot keys. None of the nine added labels contributed a diagnostic (catalog.log and comparison.log). I left the unrelated failures in place.
- I used H2 report 958 and its settings-mixed, settings-reverse and native2 logs for the earlier failures, including the auxiliary activation. windows.log established template recovery and picker navigation on Runner 082c62b659d84c869fdc40f151deb7c3a7c6357c only. H2-S’s accepted settings.log covers the corrected dispatch, foreign submit, stale Apply and cancellation guards.
- I ran npm.cmd run test:native:probe -- --case project-godot --runner-root D:/Codex/agent-workspace with HUB_GODOT_ACTIONS set to before and after. Separate Windows x64 WebView2 profiles used disposable Runner installations from 24ef95a7ef61b7d717f6408293ed6f042ab30e30 and 8c85a72b47d5ede8d0a4b853328e83d120e942cc respectively. Both revisions differ from H2-S f0e9a5169501adc46fd1c315883f1ac2bb6d6eb7. All three staged source trees matched that frozen publication exactly under src/runner (commands/project, project_management and godot).
- Early discovery passed (before.log). Late discovery initially failed because the probe expected root Review after a single Back. after.log and after-failure.json show Add-ons with the accepted deployment. The H2-S protocol test confirms this intermediate page. I added Back and checked the Add-ons path in the late branch only. That order passed on rerun (corrected.log). The early branch is unchanged from probe-original.mjs.
- before-observations.json and after-observations.json retain the two successful cases. Cold opening took 7064 and 14306 ms. Each run checked the draft on its originating connection, read the pending input, rejected ../outside, reread guidance, went Back and accepted Game Data. The Review screen and settings.view agreed on GDScript, the Godot module and enabled WorkspaceGodotMCP. Review IDs were 89064e45435b41f68ea475aba0ea003c and 8635802b9ee943348ab0fffae68550bd. Discard and reopen yielded distinct clean drafts.
- Both runs compared template status with fresh inventory, cancelled installation, preserved an independent file after stale confirmation, refreshed and installed official Standard 4.5.1 templates. The version marker matched. Cancelling deletion retained the installation and confirming removed it. Engine selection returned in Settings, New, Add and Link. Background WebView controls required no desktop input. All three runs exited with code 0 and released resources without observed activation, including the failed assertion run.
- I reused the retained D2 bb71bc9c2a24799ed0240c4644116d53184c7d04, B3-R df0b9b2188a6a74e074dd5fd7ab988723d129787 and M2 f9a5c3f6ddfd3bf40bc44ecf8efb46d5896415ef reports for deployment, build and editor behavior. H1 and its P2/P3 evidence cover existing creation, linking, no-op, stale discovery, preservation and Apply retry. Hub changed no managed Product resources. These runs stopped at Discard and did not repeat Product Apply, export, delivery or editor startup. Other OS and architectures and .NET were untested in Hub. No live Product or deployment changed.
- I checked the affected links, UTF-8 and LF preservation, Korean and English label readback, probe syntax and Git whitespace.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-197","work_group_id":"H2-R","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
