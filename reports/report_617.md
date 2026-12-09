# Session Report

## 1. Task Info
- Task Number: 617
- Task Title: Stabilize Project Registration in the Hub
- Task Title (KR): Hub 프로젝트 등록 화면 안정화
- Summary: Adopt Runner-owned registration navigation and keep the wizard content stable while requests settle. Correct Project Information editing and consolidate registration activity above the Management Log.
- Summary (KR): Runner의 등록 단계 이동 계약을 적용하고 요청 처리 중에도 화면을 유지한다. 프로젝트 정보 편집을 수정하고 등록 진행 상태를 관리 로그 위에 통합한다.

## 2. Work Plan
- Trace the native request adapter, draft settlement, and registration views against the structured Runner contract. Reproduce Product Display Name editing in an isolated Windows Hub.
- Use settled Runner phases for sidebar navigation and flush staged edits through the existing input continuations before a phase change.
- Keep page content mounted during processing and present activity in a shared region. Preserve required decisions, recovery, and explicit Review execution.
- Update the affected specifications and validate the input, navigation, activity, and screen stability independently in renderer and Windows cases.

## 3. Work Summary
- The shared wizard reads Runner's localized phase projection and uses one exact navigation request for each eligible sidebar visit. The native request adapter admits navigation and field assignment through the existing draft lease and operation settlement.
- The information editor owns staged raw values. It settles each input against Runner's current interaction, then checks the destination again. Project Name is only a placeholder for an empty Product Display Name. Organization Name reads Runner's fresh or accepted value.
- The shared activity region sits above Management Log. It keeps processing and outcome controls outside the scrollable wizard content. The page retains its controls during work and locks their actions. Failure, partial and unverified attempts expose exact result and log entry points.
- WG3 can build on ProjectRegistrationScreen for the shell, ProjectRegistrationView for stage controls, useRegistrationInformation for staged edits, and ProjectRegistrationActivity for activity. Updated the existing project_management.md specification. Applied the AgentRunnerHub project policy index and its Runner information retrieval policy.

## 4. Validation Evidence
- Windows input. The pre-change Hub and the updated Hub both accepted keyboard typing, replacement and clearing in the native Windows WebView2 probe with the isolated Runner 6670 contract. The updated probe also verified the Project Name placeholder, empty fresh Organization Name and absence of the separate Create Folder and Previous Menu controls. The reported keyboard blockage did not reproduce in the baseline probe, so its original cause remains unestablished. Before 6670, Runner's scalar input could expose the effective display name as the accepted value. The task now reads the raw value from the structured input contract.
- Renderer. All 37 focused Project Management cases passed. These cases cover direct navigation, unvisited admission, typed registration field assignment, staged input and pasted display text, child interactions, cancellation, recovery, delayed Review retention, and exact failure details. TypeScript and both locale catalogs passed. Renderer dialog cases verify picker arguments and continuations with a controlled bridge.
- Windows Runner integration. The first pass verified partial Create notification and retained log, reconnect-only rejection, and stale Unlink eligibility refresh. The broad Project Management case reached the final evidence assembly after its registration assertions, then failed on an undefined fixture variable. The fixture now returns the captured draft ID. The focused registration case isolates the New, Link and Reconnect acceptance from the wider Settings checks.
- Windows navigation and metadata. The focused registration case passed through reviewed Link, Reconnect and Create. It verified direct visits between SCM and Project Information without parent Back requests, retention on an unchanged revisit, and exact Review output for edited Organization Name and Product Display Name. A staged folder edit made the previous SCM destination unavailable and retained the organization edit. The final successful registration displayed its result while the activity row retired silently.
- Windows activity and screen retention. A disposable Git peer held the Create push while the actual WebView2 Review remained mounted at the same content bounds and 1,312-pixel Review scroll offset. The execute control remained disabled. The partial result exposed Check Result and Open Log together, with the matching notification and retained log. Native flow and delayed Review evidence are under `temp/native-probe/266ebde1-9b2c-4fa4-ae7b-5cbf1359447c`.
- Acceptance limits. The Windows flow exercised ordinary selection, input submission, disclosure, navigation and manual folder paths. The delayed Review was the native layout and scroll measurement. Paste, OS dialog selection and cancellation, and interrupted Link recovery were covered through the renderer fixture. Direct interaction with the Windows folder dialog remains unverified.

## 5. User Verification Message
- The updated Windows Hub accepted Product Display Name typing, replacement and clearing. Native evidence covers direct sidebar navigation, reviewed registration and Review stability during delayed processing. The original reported keyboard blockage remains unreproduced, and its cause remains open.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"617","task_workload_id":"04e203ebec134288ae101ff7ef9da6bf"}
<!-- TASK_END_RUNTIME_METADATA_END -->
