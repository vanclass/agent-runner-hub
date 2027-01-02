# Task Report

## Task Info
- Task Number: 1016
- Task Title: Windows notification click and Hub foreground activation
- Task Title (KR): Windows 알림 클릭과 Hub 전경 전환 검증
- Summary: The native input tool requires the popup to take focus first. Physical click activation remains unverified. No product change was justified.
- Summary (KR): 네이티브 입력 도구는 클릭 전에 팝업 포커스를 요구한다. 실제 클릭 시 전경 전환은 미확인으로 남았으며 제품 수정 근거는 없었다.

## Purpose
Resolve the remaining uncertainty from Task 1012 concerning intentional Windows notification clicks.
Passive popup delivery preserved the foreground window and keyboard focus. WebDriver DOM clicks restored the Hub and selected the originating Runner tab, but Windows rejected foreground activation with WORK_POPUP_ACTIVATE_FAILED.

## Work
- Traced DesktopNotificationStack.tsx → desktop_notifications_click in desktop_notifications.rs → the main window’s desktop-notification-clicked listener in desktopNotifications.ts. The native command checks the popup and generation. The queue captures the originating session and activation preference on execute.
- In useWorkNotificationPopups.ts, disabling desktopWorkActivateHub skips both activation and tab selection. When enabled, the current card invokes activate_hub and selects its surviving tab even after an activation error. Completion clipboard work can precede activation. The interruption case avoids that step.
- hub_window.rs accepts only MAIN, shows or unminimizes it as needed and waits for restoration. window_activation.rs checks GetForegroundWindow, requests SetForegroundWindow at most once and observes ownership within the shared 1,200 ms deadline. No evidence identified a wrong target or loss of input eligibility during dispatch.
- The native probe uses Computer Use for pointer input. Its acquire step requires foreground and keyboard readiness before act. The popup is nonfocusable with WS_EX_NOACTIVATE. A focus gesture during acquisition cannot target the card as an application action. No native click was issued. The AgentRunnerHub policy index had no applicable retrieval rule. Only this report changed.
- 팝업의 세대 확인부터 메인 창 복원과 전경 확인까지 추적했다. 설정을 끄면 활성화와 탭 선택을 모두 건너뛴다. 설정을 켜면 활성화가 실패해도 유효한 원래 탭을 선택한다. 비활성 팝업을 먼저 포커스하지 않고 클릭할 수 없어 실제 입력 권한과 전경 전환은 확인하지 못했다. 제품은 변경하지 않았다.

## Validation
- Reused Task 1012 case 3 for the unchanged activation path and fixtures (compared with d0d31ef1). Its isolated interruption test established a separate form after its initial SetForegroundWindow returned false. Before clicks, foreground, active and keyboard focus stayed on HWND 26676354 PID 34308 across passive displayed, minimized and tray checks, with zero deactivations. Popup 7015130 stayed nonactivating.
- Three hub.dom.click calls in notification-sounds.mjs reached native IPC. Hub 9506018 restored from minimized and hidden states. The remaining card selected Runner 7a6e69aa-2a06-439f-820e-bb6fd04fe8a5. All three recorded WORK_POPUP_ACTIVATE_FAILED with “SetForegroundWindow returned 0 (a different window still foreground)”. The report identifies a non-Hub foreground window after each attempt but gives no exact post-click HWND. DOM dispatch did not establish Windows input eligibility.
- Focused Chromium run 149f38e2-61bf-4fbd-9fbe-7cbba7142322 passed 2/2 after the initial line selector matched no tests and was replaced with test names. In work-notifications.spec.mjs, a simulated request click with activation off produced no actions and kept the second tab. The interruption event selected its originating tab with activation on. Neither test measured OS focus. No fresh desktop run or physical-click result for either setting.
- 작업 1012에서 알림 표시 중 전경과 키보드 포커스는 별도 창에 유지됐다. DOM 클릭 3회 모두 전경 전환에 실패했으나 창 복원과 원래 탭 선택은 확인됐다. 클릭 후 다른 전경 창의 정확한 핸들은 보고서에 없다. 이번 Chromium 테스트 2건은 통과했으며 실제 Windows 클릭 결과는 미확인이다.

## Findings
- In an isolated Hub, enable “Activate Hub and select originating Runner tab”, select Runner B, minimize the Hub and focus the independent test form. Trigger a Work Interrupted card from Runner A. Verify unchanged foreground and keyboard focus on delivery, then physically left-click the card once without switching windows. Record the form and main HWNDs, GetForegroundWindow and GetGUIThreadInfo before and after, selected tab and any exact Hub activation diagnostic.
- Expect a visible, restored Hub with its main HWND foreground and A selected. Repeat with the option off and a fresh incident. Expect the form to retain foreground and keyboard focus, Hub minimized and B selected. A successful foreground observation alone does not identify the API return value.
- 격리된 Hub에서 B 탭을 선택하고 최소화한 뒤 별도 창에 포커스를 둔다. A의 작업 중단 알림이 포커스를 뺏지 않는지 확인하고 카드를 마우스로 한 번 클릭한다. 설정을 켜면 Hub가 복원되어 전경 창이 되고 A가 선택돼야 한다. 끈 상태에서 새 알림으로 반복하면 별도 창의 전경과 포커스, Hub 최소화 및 B 선택이 유지돼야 한다. 전후 창 핸들과 활성화 오류 원문을 기록한다.
