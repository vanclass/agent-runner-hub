# Session Report

## 1. Task Info
- Task Number: 601
- Task Title: Native Single Entry Admission Verification
- Task Title (KR): 단일 입력의 네이티브 작업 접수 검증
- Summary: Verify assigned Runner settings, exact instruction delivery, and canonical Target rejection through native admission.
- Summary (KR): 네이티브 접수 경로에서 배정된 Runner 설정, 지시문 원문 전달, 대상 불일치 거부를 검증합니다.

## 2. Work Plan
- Reuse Task 598’s catalog, settings application, and isolation evidence for the properties already observed.
- Find a supported isolated Runner path that prevents external notifications. Submit a matching instruction and a mismatched Target through Single Entry and check settings, payload, and admission evidence.
- Repair production code only if native evidence establishes an in-scope defect. Record each observation and any limiting prerequisite.

## 3. Work Summary
- Reused Task 598’s WG1 implementation and its catalog, promotion, and configuration evidence.
- Ran the existing background Windows Hub probes against an isolated Runner installation created from Workspace revision `c25e14ec2b8cc78cd4b1f98816f11bbde42fac8a`. The fixture reused the configured Codex test account through the supported profile junction, contained Git to local peers, and had no Telegram registry.
- Corrected the fixture setup by initializing its Project registry and using Runner-generated first-run preferences as the preservation baseline. The early runs exposed these setup issues before a clean acceptance result could be recorded.
- Updated the mismatch probe to consult the assigned Runner’s retained Work observation alongside transport receipts and to correlate rejection with the earlier settings apply. No production source changed.

## 4. Validation Evidence
- The Windows promotion case passed. The promoted standby applied the selected Project Target and the independently chosen reasoning effort of `low` instead of `medium`. Apply receipt 7 preceded Work request 15 and canonical start event 5. Runner retained the original 261 instruction bytes with SHA-256 `41187d64a2b772d4cc75189045ebececd6241df249ae83e3d6fb906ffa5d50f5`. The Task succeeded and released its execution. [Promotion evidence](../temp/native-probe/81d8f87e-602a-44a0-ba7c-276eb337940e/single-entry-settings-promotion/evidence.json)
- The focused Windows mismatch rerun passed with the probe change. The selected Target was `project:HubActions341a6338e496` and the instruction named `HubActions7edabd8f9b89`. Assigned Runner Work request 15 returned terminal `TARGET_BINDING_MISMATCH` at Work event 2, with no started event, Work ID, or persisted Task instruction. Runner’s journal independently recorded `input_rejected` from `validate_target_binding` while the Task workload root was absent. [Mismatch evidence](../temp/native-probe/527e6df5-0e7d-4bb1-8633-33c879a3b4a6/single-entry-settings-target-mismatch/evidence.json) · [Runner admission journal observation](../temp/native-probe/527e6df5-0e7d-4bb1-8633-33c879a3b4a6/single-entry-settings-target-mismatch/runner-admission.json)
- Both passing cases verified unchanged settings and zero Work requests on the unrelated Runner and replacement standby, byte-identical installed Runner preferences and Telegram registry, no Telegram registry in the disposable installation, and clean native process and fixture teardown. The promotion assertions were unaffected by the mismatch-only probe change.
- The Windows frontend and native probe builds, ordinary native library check, probe syntax check, and Git diff check passed.

## 5. User Verification Message
- Both remaining Single Entry behaviors were verified through the native Windows Hub and real Runner admission. No manual verification is pending.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"601","task_workload_id":"265b4371060a470080e768397e5df5b7"}
<!-- TASK_END_RUNTIME_METADATA_END -->
