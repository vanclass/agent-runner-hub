# Task Report

## Task Info
- Task Number: 958
- Task Title: Manage Godot export templates and verify Hub Product settings
- Task Title (KR): Hub 후속 관리 기능
- Summary: Hub installed and deleted official Godot export templates. The Windows test verified all three Product settings, but loading BuildWeave actions early can block path entry or Review.
- Summary (KR): Hub에서 공식 Godot 내보내기 템플릿을 설치하고 삭제했다. Windows 창에서 제품 설정 세 가지를 확인했지만, BuildWeave 작업을 먼저 불러오면 경로 입력이나 변경 검토가 막힐 수 있다.

## Purpose
Runner의 보완된 빌드 경로를 포함해 템플릿 관리, 데이터 배포, 빌드와 에디터 연동을 Hub 프로젝트 화면에서 사용할 수 있는지 실제 조작으로 확인하고 빠진 연결을 보완한다.

## Work
- This Candidate covers ir-192 H2 in AgentRunnerHub from 7e4ea056919cef74a8e948eca41fa04cc0231f2c. I retained the six earlier publications listed in the follow-up plan, including P1’s portable binding, and all later integrated changes. Runner assigns the new revision after handoff.
- H1 (e61c13f519fe6aa61974f3fec9cd0da257331ee4) already displayed template status. I extended src/hub/useGodot.ts and src/hub/GodotManagement.tsx to show the version, path and localized status and offer only the matching Runner action. The existing confirmation sends Runner’s complete review back. Runner retains file ownership. I updated src/hub/locales/en.json and ko.json.
- I checked AgentRunnerHub’s PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. The returned inventory already includes template permissions and status, so the change adds no polling. Existing ProjectSettingsView controls carry the Data Sheet, BuildWeave and Editor Integration settings. The native adapter and Product Apply logic are unchanged.
- I extended tests/native/webdriver/project-godot.mjs and project-management-fixture.py with isolated roaming data, template checks and draft readback. The existing implementation index still routes to docs/implementation_specs/project_management.md. I updated that specification, docs/godot_engines.md for operators and tools/native-probe/README.md for test setup.
- Loading BuildWeave actions can break later input and Review in the same Runner draft. I preserved the failing evidence and requested a Workspace correction. This Candidate cannot fix the Runner producer.

## Validation
- Invocation 62f278b007d04feda0e31ec5b61d860b retains the evidence below. I ran npm.cmd ci, npm.cmd run build and npm.cmd run test:e2e -- project-management.spec.mjs --grep Godot. The first build rejected two translation key expressions (typecheck.log). After correction, both builds and three simulated Chromium checks per run passed (chromium-initial.log and chromium.log).
- npm.cmd run test:i18n failed on dynamic and existing keys (catalog-initial.log). After I made the added messages statically discoverable, the checker found the same 45 errors as the starting source and no additions (catalog-comparison.log). The aggregate remains failing. I checked saved English and Korean fields, UTF-8, unchanged bytes, LF, related links and Git whitespace.
- I used npm.cmd run test:native:probe -- --case project-godot --runner-root D:/Codex/agent-workspace. The original case passed (baseline.log). The first extension failed a literal path comparison (native1.log). I changed it to compare the dialog path with the isolated Windows destination using path.relative.
- In native2.log the window completed the template checks and loaded the Godot action. Opening the deployment path then returned PROJECT_MANAGEMENT_REQUEST_FAILED. The fixture also reported an auxiliary foreground activation. Exit code was zero and resources were released. The aggregate failed.
- The final Windows x64 WebView2 run passed (windows.log, 9bffd707-4992-46fb-8718-0541e5e54ddf). It used a disposable copy of Runner 082c62b659d84c869fdc40f151deb7c3a7c6357c. Its commands/project, godot and project_management trees matched B3-R df0b9b2188a6a74e074dd5fd7ab988723d129787. The window opened cold in 5151 ms. No activation or forced exit was observed. The process exited with code 0 and released resources.
- The selected Standard 4.5.1 engine showed missing templates. Cancelling installation kept that state. Runner rejected a stale confirmation after an independent file appeared and preserved it. After refresh and retry the version file matched 4.5.1.stable. Cancelling deletion preserved the installation. Confirming deletion removed the payload. Fresh inventory and Hub agreed throughout.
- The unchanged Settings controls selected WorkspaceGodotMCP and enabled it, selected the Godot BuildWeave module and accepted GDScript at Game Data after rejecting ../outside. Runner settings.view and Review 77bb89b637134ff1a6b57c3c5929dd70 matched. Returning, loading the Godot build action, discarding and reopening succeeded. Settings, New, Add and Link also retained engine selection and cancellation behavior.
- D2 bb71bc9c2a24799ed0240c4644116d53184c7d04, M2 f9a5c3f6ddfd3bf40bc44ecf8efb46d5896415ef and B3-R supply the prior deployment, editor and build evidence. H2 changed no managed Product resources or platform packages. This run exercised the Hub settings through Discard. It did not repeat Product Apply, export, delivery or editor startup. Other hosts, architectures and .NET were not exercised in Hub. No live Product or service was changed.

## Findings
- The isolated Runner dispatch in settings-mixed.log reproduced the native failure. After BuildWeave action discovery, management_settings.py reads a missing BuildReleaseInteraction.editing attribute. A fresh view fails too. Back recovers the deployment screen. In settings-reverse.log discovery after deployment left Review unavailable at the root. With no discovery before Review, settings-draft.log shows the corrected values.
- Runner should correct scalar projection and Review eligibility after inline action discovery. Recheck both orders in the same Hub draft before closing H2 or relying on this sequence in V1.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-197","work_group_id":"H2","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
