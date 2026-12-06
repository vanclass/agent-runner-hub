# Session Report

## 1. Task Info
- Task Number: 490
- Task Title: Show Generation Cache startup waits in the Runner header
- Task Title (KR): Runner 헤더에 Generation Cache 시작 대기 상태 표시
- Summary: Replace the supported PTY cache-lock diagnostic with one localized startup progress message per Runner session.
- Summary (KR): 지원되는 PTY 캐시 잠금 진단을 Runner 세션별 다국어 시작 대기 메시지로 표시합니다.

## 2. Work Plan
- Recognize the exact cache-lock event with a bounded streaming filter at the existing RunnerSession PTY boundary. Reuse the Runner header progress row and retire the status with readiness or terminal lifecycle completion. Test forwarding, provenance, localization and lifecycle in the existing PTY fixture, then update the terminal specification.

## 3. Work Summary
- Added `src/hub/runnerStartupOutput.ts` to consume only complete `runner_generation_cache_waiting` bootstrap lines with the `acquire cache lock` operation. Unmatched bytes continue in order. Provenance-marked batches and in-band provenance output stay intact.
- `RunnerSession` owns the elapsed wait and retires it on Local Control readiness or disconnection, launch failure, exit, close, replacement and disposal. Wait updates refresh the existing English and Korean header progress row directly. They carry no cache path or lock-owner fields and create no Work or Hub event-history records.
- Updated the existing [Runner terminal specification](../docs/implementation_specs/runner_terminals.md#original-runner-terminal-output) and its index route. Added focused coverage through `tests/e2e/runner-startup-waiting.mjs` using the existing Runner PTY fixture.

## 4. Validation Evidence
- `npm run build` and `npm run test:i18n` passed. Source and catalogs passed strict UTF-8, no-BOM and LF checks, and `git diff --check` passed.
- Ten selected Chromium E2E cases passed. Coverage included every byte split of a valid diagnostic, malformed and oversized byte preservation, PTY acknowledgments, provenance replay, input replies, retirement and late delivery. The test report includes English Light and Korean Black header screenshots. See `test-results/web-app/648d3eda-e598-4f40-899c-5f158a7c2115/report/index.html`.
- Two broader regression cases failed on both the task candidate and baseline `9113bc3`. The two-tab case timed out waiting for a foreground fixture observation. The generated-image case retained the previous selection after the fixture added a new image. The isolated baseline reproduced each failing assertion independently.
- The browser tests exercised the production Hub, bridge consumer and xterm with fixture PTY events. Actual native Generation Cache contention was outside the executed checks. If the native transport includes a wait line in a provenance-marked batch, the consumer preserves that batch as terminal output.

## 5. User Verification Message
- During a cache-lock wait, the affected Runner header shows one localized progress row. The elapsed time updates on subsequent diagnostics, and the row disappears when the Runner connects or ends.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"490","task_workload_id":"461d1b5aed894b3b908b3f4461e022d2"}
<!-- TASK_END_RUNTIME_METADATA_END -->
