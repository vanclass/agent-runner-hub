# Task Report

## Task Info
- Task Number: 970
- Task Title: Preserve explicit Product choices across Runner restarts
- Task Title (KR): 러너 재시작 후 사용자의 제품 및 콘셉트 선택 유지
- Summary: Repeated Language lists respect explicit choices. Verified inherited Design hints and combined Art restoration in the native Hub and discussion warnings with authenticated Runner fixtures.
- Summary (KR): 언어 목록을 다시 열어도 직접 선택한 작업과 콘셉트를 유지합니다. 네이티브 허브에서 디자인 상속 정보와 아트 복수 선택 복원을 확인하고 인증된 러너에서 논의 경고를 검증했습니다.

## Purpose
- Preserve the user's confirmed Product and detailed selections across Runner tab restarts without allowing restoration hints to override subsequent user decisions.
- Establish reliable acceptance evidence for the remaining Design, Art and Language restart paths identified in report_969.

## Work
- Reproduced both Language overrides in Chromium (cb33a175). After restart, selecting another concept and listing again unchecked it. Choosing New and listing again switched the operation back to Modify. Even a cached response ran both setters.
- The Language picker now derives its suggestion from the current rows. It checks the full Product target, domain, concept ID and any known revision. A missing or changed row retires the hint. Choosing an operation, selecting a row or editing a new draft takes precedence. Copy resets the selection when crossing source contexts. Only Begin submits an operation.
- RunnerLanguage owns the discussion and catalog lifetime. A changed discussion invalidates the suggestion and a late bind must still own its initialization before adopting the target. The picker checks the discussion again after awaiting the list. Existing tab assignment, recovery and command owners still control replacement, readiness and duplicate suppression.
- Registered Design choices and inheritance remain decisions. An unregistered implicit main and confirmed Art settings are eligible for automatic restoration. The probes use disposable Projects, a controlled Advisor and existing Runner control channels. No user discussion, protocol, startup option, persistence format or worker shutdown behavior changed.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. No additional production request was needed. Updated the existing docs/implementation_specs/runner_session_config.md route from IMPLEMENTATION_SPEC_INDEX.md to explain precedence in src/hub/LanguagePanel.tsx and connect the Language, Design and native Product checks.
- 언어 목록을 다시 열 때 직접 선택한 콘셉트나 작업을 덮어쓰던 문제를 재현하고 수정했습니다. 제품과 분야, 콘셉트 ID 및 확인 가능한 리비전이 일치할 때만 이전 선택을 제안합니다. 등록된 디자인 작업과 상속은 사용자가 다시 결정하며 복원만으로 작업을 시작하지 않습니다.

## Validation
- Build and source hygiene checks passed, including the seven affected specification links and the existing index route. The changed selection and catalog ownership were reviewed against the implementation.
- npm run build passed. Focused Chromium runs used npm run test:e2e in this checkout. The first authenticated attempts (c1595727 and a59bc764) exceeded the suite-wide 120 s budget. Extended the invocation limit to cover existing per-case deadlines without changing production timeouts.

### Native Hub
- Windows background WebView, scripted DOM gestures and installed Runner in a disposable installation. product-selection passed (34f26c45). Registered Design Back, Escape and Cancel left the domain empty. Selecting shop from main reported New with donor main. Individual restart retained Game, left the active domain empty and displayed shop, New and main as previous. No inheritance replay.
- Selected minigame then main. Runner confirmed its canonical order [main, minigame] and inspect-with-correction without an inspection workload. Individual and bulk replacements matched the confirmed ordered array, operation, Project, Product and registration. The field showed the domain and the sidebar tooltip identified the Product. Idle Language and implicit Design main also passed. Four tabs and standby succeeded.
- 네이티브 허브에서 상속 원본이 이전 선택으로만 표시됐습니다. 개별 및 전체 재시작 후 아트 콘셉트 순서와 검사 방식이 러너의 확인값과 일치했습니다.

### Authenticated fixtures
- Chromium with simulated PTY and Hub bridge, disposable Git Products and authenticated Runner control. Design history (f72998e0) passed. A controlled Advisor consultation populated actual history. The same concept warned about changing operation and another warned about a new discussion and recovery. Back and Cancel retained main, Modify and the discussion identity.
- Language (b85c02af) passed both registrations, with and without Inbox. Each Hub restart used a different authenticated Runner session on the same disposable repository. Matching completed concept IDs and subdomains were observed before opening the list. Explicit selection, exact document read, Modify, controlled follow-up consultation and leave succeeded. Registration and discussion turns were fixture setup and explicit test actions.
- Both passed again (be2d38d1) with assertions for Product, domain, discussion ID, operation, concept, tooltip, displayed name and optional subdomain. The current row matched the ID and remained unchecked until explicit selection. No previous-selection label appeared over the confirmed discussion.
- 인증된 러너의 실제 논의 이력에서 두 가지 디자인 경고와 취소를 확인했습니다. 하위 분야가 없거나 Inbox인 언어 콘셉트 모두 재시작 후 같은 ID를 유지했고 직접 선택한 뒤 수정 및 후속 논의가 가능했습니다.

### Simulated transport
- Language (cba5e665, 11 passed) covered the two original failures, an edited draft, Modify, Rename, Fresh and Copy, missing and changed IDs, changed revision, grouping and reuse. A delayed catalog return (66b85cc4) also respected explicit New. The restart tests saw a single list and no subject mutation.
- Design, Art and Quick Settings (8d1260ef, 20 passed) covered individual and bulk settings, registered decisions, registration and domain changes, recovery, duplicate suppression and submission gating. A simulated different Product during delayed discovery stopped the old domain command. Four additional recovery and generation checks passed (f242eeb1).
- 모의 전송에서 원래 두 실패를 수정 후 재검증했습니다. 지연된 목록 응답, 사라지거나 변경된 콘셉트, 직접 선택한 작업, 복구 우선순위, 중복 방지 및 제출 가능 시점을 확인했습니다.

## Findings
- The installed Runner exposes Language concept ID, name and subdomain. Its list carries a repository revision, which is not a per-concept revision. The changed concept revision check used simulated data. Concurrent live catalog changes and physical desktop input were not exercised.
- Registered Language restart and history-dependent warnings used authenticated fixtures with a simulated shell. The native probe covered idle Language and registered Design cancellation without consultation history. It did not exercise those two fixture scenarios end to end through the desktop transport.
- Two external workers still awaited handle release at bulk readback. They can keep the overall panel pending after every tab succeeds. Worker shutdown was outside scope.
- 콘셉트별 리비전 변경은 모의 데이터로 검증했습니다. 등록된 언어 콘셉트와 논의 이력에 따른 경고는 인증된 테스트 환경에서 확인했으며 실제 데스크톱 전송 경로까지 확인하지는 않았습니다. 전체 재시작 시 외부 작업자 두 개의 핸들 해제는 대기 중이었습니다.
