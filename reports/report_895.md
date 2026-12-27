# Task Report

## Task Info
- Task Number: 895
- Task Title: Restore informational Hub Log entries for historical Send Revision successes
- Task Title (KR): Hub Log에서 과거 Send Revision 성공 기록의 정보 표시 복원
- Summary: Historical observations and current invocations display as informational entries with distinct diagnostics. Interruption and failure classifications remain unchanged.
- Summary (KR): 과거 관찰 성공과 현재 호출 성공을 각각의 진단 내용과 함께 정보 항목으로 표시합니다. 중단과 실패 분류는 유지했습니다.

## Purpose
- Previously persisted WORK_POPUP_BROWSER_OBSERVED records are now classified as failures after the Send Revision completion change, although those records represented successful local observations.

## Work
- In `src/hub/HubLog.ts`, restored `WORK_POPUP_BROWSER_OBSERVED` alongside `WORK_POPUP_BROWSER_INVOKED` only for system `desktop-work-popup/completion-url` entries. The formatter retains the original diagnostic and code. Send behavior and storage are unchanged.
- 해당 시스템 로그에서만 과거 관찰 코드도 일반 정보로 분류하도록 수정했습니다. 원래 진단과 코드를 유지하며 전송 동작과 저장 방식은 변경하지 않았습니다.
- Checked the AgentRunnerHub Project policy index. No retrieval policy applied. The Hub Log surface belongs to the AgentRunnerHub root web app. No design domain or concept was registered.

## Validation
- `node --test tests/hub-log-completion.test.mjs` reproduced the historical failure heading and tone before the fix. Afterward the actual formatter passed all four cases with frozen inputs and exact messages. Both successes omit the failure heading, interruption remains a warning and failure retains its failure tone. No browser automation ran.
- 수정 전에는 과거 관찰 기록에 실패 제목과 실패 스타일이 적용되는 문제를 재현했습니다. 수정 후 실제 포매터에서 네 사례의 메시지와 분류를 확인했습니다. 두 성공 기록에는 실패 제목이 없고 중단은 경고, 실패는 실패로 유지됩니다. 브라우저 자동화는 실행하지 않았습니다.
