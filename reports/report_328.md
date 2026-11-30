# Session Report

## 1. Task Info
- Task Number: 328
- Task Title: Verify installed Runner account usage delivery
- Task Title (KR): 설치된 Runner의 계정 사용량 전달 확인
- Summary: Update the Korean reset-credit label and check installed Runner account usage delivery through the Hub.
- Summary (KR): 한국어 초기화권 레이블을 수정하고 Hub에서 설치된 Runner의 계정 사용량 전달을 확인합니다.

## 2. Work Plan
- Set the Korean reset-credit label to 초기화권 and verify the locale entry.
- Reuse native Hub tooling to observe the installed Runner connection, submit one ordinary `/status` after Local Control subscribes, and check the corresponding sidebar account.
- Correct only a verified Hub defect or record the precise evidence boundary.

## 3. Work Summary
- Changed `accountUsage.resetCredits` in `src/hub/locales/ko.json` from 초기화 크레딧 to 초기화권.
- Reused the Windows native Hub harness with the installed Runner and its ordinary startup account. Submitted `/status` once through the Runner composer after Local Control confirmed account usage coverage.

## 4. Validation Evidence
- Parsed the Korean locale and verified that the exact label replacement was the only byte change. The frontend build, Windows native probe build, and ordinary native library check passed.
- The owned PTY on generation 2 had accepted subscription 2 covering `account.usage.changed`. The probe observed a projected usage event with weekly remaining percentage, weekly reset time, reset credits, and account credit balance. Its account label matched a visible sidebar row.
- The sidebar already had one account row before submission and still had one afterward. The probe captured neither a completed `/status` receipt nor before-and-after values for the row. It classified the check as unverified for command correlation and a sidebar value update. No concrete Hub defect was established.
- Native probe evidence is in `temp/native-probe/f928e218-aaad-4191-af40-1ea233594acc/installed-account-usage/evidence.json`. The command was submitted once.

## 5. User Verification Message
- The Korean label is 초기화권. The installed Runner delivered an account usage event to the Hub, and the event matched the visible account. Whether that submission refreshed the row's displayed values remains unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"328","task_workload_id":"17cea0090e2c4d04bf63078bdf58f03a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
