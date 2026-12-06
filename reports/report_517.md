# Session Report

## 1. Task Info
- Task Number: 517
- Task Title: Verify native ChatGPT message submission in Chrome
- Task Title (KR): Chrome에서 Windows 접근성 API로 ChatGPT 메시지 전송 검증
- Summary: Evaluate conversation targeting, composer readiness, and direct Send invocation in the existing authenticated Chrome profile.
- Summary (KR): 기존 인증된 Chrome 프로필에서 대화 URL 식별, 입력창 준비 상태 확인, 전송 버튼 직접 호출 가능성을 검증한다.

## 2. Work Plan
- Use one disposable ChatGPT conversation in ordinary Chrome. Locate the requested URL and its document through Windows UI Automation, then inspect composer readiness and Send availability.
- Reuse the confirmed ValuePattern.SetValue path and invoke Send at most once. Verify delivery in the intended document, observe foreground changes, and record what this path requires for WG2.

## 3. Work Summary
- Ran one bounded investigation in a fresh Runner-owned window of the ordinary Chrome profile. Windows UI Automation located the window by the selected tab's exact disposable ChatGPT URL. The investigation reached a native document-exposure limit before text entry or submission.
- WG2's candidate is a Windows-only accessibility adapter. Locate the selected tab by the Chrome omnibox value, require a matching web document and a unique enabled, writable composer, then call `ValuePattern.SetValue` and require an enabled Send button with `InvokePattern`. Verify the sent message in that document after one invocation. The shared Hub code can pass the URL and message to the adapter and receive the outcome. This path still requires a native document and delivery proof before WG2 can rely on it.

## 4. Validation Evidence
- **Targeting verified for the selected test tab.** Runner opened a fresh disposable ChatGPT tab with a unique URL fragment. Of two native Chrome windows, exactly one Chrome `OmniboxViewViews` edit matched the requested URL through `ValuePattern`. The class identified the Korean-localized omnibox without depending on its accessible name. A stored `/c/…` conversation and native URL opening were outside the observed path.
- **Web readiness observed, native readiness blocked.** The owned page reached `document.readyState=complete`, showed one visible editor, and had zero user messages. Chrome UI Automation initially exposed a web document for the fixture's `about:blank` tab. After that tab was closed, the matched Chrome window exposed an empty `ContentsWebView` document wrapper. Native MSAA client queries on the two visible render hosts returned objects without making a matching ChatGPT document available to UI Automation. The native probe therefore could not identify the composer or observe Send becoming enabled.
- **Text entry and submission.** The previously confirmed `ValuePattern.SetValue` result remains prior evidence. This run stopped before another text-entry call. `InvokePattern` support and actual message delivery remain unverified. Zero messages were sent.
- **Activation and permissions.** The fixture selected the disposable tab through Runner Browser Control. The matched Chrome window was in the background during the native probes, which issued no foreground request or mouse or keyboard input. Read access used the ordinary Windows session and the existing Chrome enrollment with no new approval or elevation. Whether foreground activation is required for native web-document exposure, and whether native submission can run without recurring approval, remain unverified.

## 5. User Verification Message
- WG2 cannot yet rely on native submission. The missing evidence is a URL-bound ChatGPT document exposed to Windows accessibility in the ordinary Chrome profile, followed by one confirmed Send invocation in a disposable conversation.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"517","task_workload_id":"5d7a0b7c764240819d7c726ffaec8325"}
<!-- TASK_END_RUNTIME_METADATA_END -->
