# Session Report

## 1. Task Info
- Task Number: 478
- Task Title: Share the verified Runner installation with transient Hub instances
- Task Title (KR): 임시 Hub 인스턴스에 검증된 Runner 설치 위치 공유
- Summary: Save the normalized installation root in native app data, migrate the persistent Hub's legacy value, and verify the shared location before admitting either instance to Single Entry.
- Summary (KR): 정규화된 설치 경로를 네이티브 앱 데이터에 저장하고 기존 영구 Hub의 값을 이전하며, 공유 경로를 검증한 뒤 Single Entry에 진입한다.

## 2. Work Plan
- Add a native installation-location store with atomic publication authorized by the persistent Instance lease.
- Load and verify the shared root through the existing installation flow. Migrate the persistent legacy value after verification and carry any startup failure into setup.
- Exercise startup, correction, allocation, migration, and instance isolation with focused browser and native tests. Update the installation startup and storage specifications.

## 3. Work Summary
- Added an app-local installation file that contains the normalized Runner root. The native Instance lease gates atomic publication, and startup can read the file from either WebView profile.
- Migrated the persistent Hub's legacy value after successful verification. Shared reads take precedence, and a failed migration retains the legacy value.
- Routed startup through the existing resolver and workspace admission. A valid installation goes directly to Single Entry, and setup reuses the path and diagnostic from a failed check. Manual changes retain existing tab roots.
- Updated installation and storage specifications, the browser fixtures, and the Windows multi-instance probe.

## 4. Validation Evidence
- TypeScript compilation passed. The focused Chromium batch passed 13 checks covering automatic admission, migration, correction, probe count, and preference behavior. The strengthened multi-instance fixture and the installation picker regression also passed on targeted reruns.
- The Windows Rust storage test passed. It verified normalized file contents, transient write denial, migration precedence, and replacement by the persistent owner.
- The Windows `instance-storage` probe passed using the normally installed Runner and isolated Hub processes. It observed Single Entry at the transient window's first display and a successful Runner allocation. It also verified real-profile legacy migration, native write denial, fresh transient preferences and workspace, and persistent restoration after restart. Evidence is in `temp/native-probe/4a93133c-69d6-4878-83da-ee9d446ca51c/instance-storage/evidence.json`.
- The Windows probe checked the first displayed state after startup. The absence of any setup mount during pending verification was checked by the Chromium fixture. macOS native execution was unavailable on this Windows host.

## 5. User Verification Message
- A new transient Hub should open directly in Single Entry once the persistent Hub has verified and saved the Runner installation. Adding a Runner from that window uses the inherited installation.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:747178e999ccf4307dd01e32c8ca039ddbefc8a268f0aac216c5000a114c1c8b","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src/hub/Hub.tsx`
- Resolver outcome: RESOLVED
- Resulting revision: `635c36f0132a15ba0827eb320618216bb02a8a1e`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:747178e999ccf4307dd01e32c8ca039ddbefc8a268f0aac216c5000a114c1c8b","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"478","task_workload_id":"562a8a235a584372855b59089c09f272"}
<!-- TASK_END_RUNTIME_METADATA_END -->
