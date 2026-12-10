# Session Report

## 1. Task Info
- Task Number: 653
- Task Title: Verify Windows Hub account reservation feedback
- Task Title (KR): Windows Hub 계정 변경 예약 피드백 검증
- Summary: Prepare the existing isolated native probe with a test-owned Direct Root and verify account reservation registration and cancellation.
- Summary (KR): 기존 격리 네이티브 프로브에 테스트 전용 Direct Root를 설정하고 계정 변경 예약 등록과 취소를 검증합니다.

## 2. Work Plan
- Reuse the native probe's supported alternate Direct Root configuration path. Verify shared preference preservation and notification containment before Work submission. Run only the Windows account reservation case and record the matching receipts, terminal and Hub presentation, effective Account, and owned resource settlement, or the exact prerequisite that blocks those observations.

## 3. Work Summary
- The account reservation probe takes its candidate working directory from the existing `--direct-root` option. It checks that directory and uses the authenticated Runner session configuration plan and apply path, with an unchanged Direct Root preference required before Apply.
- The probe uses the existing validate-only settlement notification check before any configuration Apply or Work submission. Changes are limited to the native case and its CLI wiring.

## 4. Validation Evidence
- Node syntax checks for both changed modules, CLI help for case and Root selection, and `git diff --check` passed. The native harness built the Windows Hub and passed its ordinary native library check.
- The selected native case reached the displayed Windows Hub with a new, valid test-owned directory. The Runner's read-only `session_config.plan` request did not yield an authoritative receipt within the existing timeout. The probe stopped before Apply or Work submission with “Read-only authoritative receipt unverified; do not resubmit.” The alternate Root's configuration impact remains unverified.
- The installed Runner's existing validate-only notification check independently returned `configured: true`. Successful Direct Run settlement can send an external notification. The disposable Runner fixture stages source and runtime dependencies with an empty local Provider profile store, so it could not supply the two configured profiles required here.
- The shared Direct Root preference SHA-256 matched before and after. The historical Task 581 directory was absent. The native owner recorded a nonactivating Hub exit with code 0, no forced stop, and listener release. The profile, build lease, and test-owned candidate directory were released. Evidence is in `temp/native-probe/d43ed338-0363-495d-b4f4-7e89b4fd9107/account-reservation-presentation/evidence.json`.
- Registration and cancellation, their matching Runner receipts and terminal messages, the reservation markers, duplicate Hub card and Quick Settings message suppression, Activity clearance, preservation of the effective Account across both operations, and settlement of an eligible Work execution all remain unverified.

## 5. User Verification Message
- The Windows Hub probe reached configuration preflight with a test-owned Root. The plan receipt was unverified, and the installed Runner has external settlement notifications configured. Acceptance requires an isolated Runner with two configured profiles for the same Provider, contained notifications, and a confirmed preference-preserving Direct Root.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"653","task_workload_id":"5e76163d42c84f88b29a149aa586ec85"}
<!-- TASK_END_RUNTIME_METADATA_END -->
