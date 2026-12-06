use super::{conversation, web_url, BrowserFailure, Conversation};
use std::{
    ffi::OsString, os::windows::ffi::OsStringExt, path::{Path, PathBuf}, process::Command,
    thread, time::{Duration, Instant},
};
use tauri::Url;
use windows::{
    core::{w, BSTR, Interface, PCWSTR, PWSTR},
    Win32::{
        Foundation::{CloseHandle, ERROR_SUCCESS, HWND},
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
            Registry::{RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ},
            Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION},
            Variant::VARIANT,
        },
        UI::{
            Accessibility::*,
            WindowsAndMessaging::{GetForegroundWindow, IsIconic, SetForegroundWindow, ShowWindowAsync, SW_RESTORE},
        },
    },
};

fn chrome_path() -> Option<PathBuf> {
    let registered = [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE].into_iter().filter_map(|key| {
        let mut buffer = [0u16; 1024];
        let mut bytes = size_of_val(&buffer) as u32;
        let status = unsafe {
            RegGetValueW(
                key, w!("Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe"),
                PCWSTR::null(), RRF_RT_REG_SZ, None, Some(buffer.as_mut_ptr().cast()), Some(&mut bytes),
            )
        };
        (status == ERROR_SUCCESS && bytes >= 2)
            .then(|| PathBuf::from(OsString::from_wide(&buffer[..bytes as usize / 2 - 1])))
    });
    let standard = ["LOCALAPPDATA", "ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(|root| PathBuf::from(root).join("Google/Chrome/Application/chrome.exe"));
    registered.chain(standard).find(|path| path.is_absolute() && path.is_file()
        && path.file_name().is_some_and(|name| name.eq_ignore_ascii_case("chrome.exe")))
}

fn open(url: &Url) -> Result<(), BrowserFailure> {
    let path = chrome_path().ok_or(BrowserFailure::new(
        "WORK_POPUP_BROWSER_LAUNCH", "Installed Google Chrome executable could not be found",
    ))?;
    // A normal Chrome command line delegates to its running instance when applicable.
    Command::new(path).arg(url.as_str()).spawn().map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_LAUNCH", "Windows could not start Chrome for the configured URL",
    ))?;
    Ok(())
}

fn chrome_process(pid: u32) -> bool {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let mut path = [0u16; 1024];
        let mut size = path.len() as u32;
        let queried = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut size);
        let _ = CloseHandle(process);
        queried.is_ok() && Path::new(&OsString::from_wide(&path[..size as usize])).file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("chrome.exe"))
    }
}

fn unique<T>(mut matches: impl Iterator<Item = T>) -> Option<T> {
    let first = matches.next()?;
    matches.next().is_none().then_some(first)
}

fn visible(element: &IUIAutomationElement) -> bool {
    unsafe { element.CurrentIsOffscreen().is_ok_and(|hidden| !hidden.as_bool()) }
}

fn enabled(element: &IUIAutomationElement) -> bool {
    unsafe { element.CurrentIsEnabled().is_ok_and(|enabled| enabled.as_bool()) }
}

fn value_pattern(element: &IUIAutomationElement) -> windows::core::Result<IUIAutomationValuePattern> {
    unsafe { element.GetCurrentPatternAs(UIA_ValuePatternId) }
}

fn value(element: &IUIAutomationElement) -> Option<String> {
    unsafe { String::try_from(&value_pattern(element).ok()?.CurrentValue().ok()?).ok() }
}

fn composer_text(composer: &IUIAutomationElement) -> Option<String> {
    unsafe {
        let pattern: IUIAutomationTextPattern = composer.GetCurrentPatternAs(UIA_TextPatternId).ok()?;
        let text = pattern.DocumentRange().ok()?.GetText(-1).ok()?;
        String::try_from(&text).ok()
    }
}

fn same_text(actual: &str, expected: &str) -> bool {
    actual == expected || actual.replace("\r\n", "\n") == expected.replace("\r\n", "\n")
}

fn wait<T>(deadline: Instant, mut observe: impl FnMut() -> Option<T>) -> Option<T> {
    while Instant::now() < deadline {
        if let Some(observed) = observe() {
            return (Instant::now() < deadline).then_some(observed);
        }
        thread::sleep(Duration::from_millis(140).min(deadline.saturating_duration_since(Instant::now())));
    }
    None
}

const UIA_FAILED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_UIA", "Windows UI Automation could not be initialized",
);
const TARGET_FAILED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_TARGET", "Could not verify the active Chrome conversation",
);
const NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_READY", "The conversation composer did not become ready",
);
const HAS_DRAFT: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_DRAFT", "The conversation already contains a draft",
);
const MESSAGE_MISMATCH: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_MESSAGE_MISMATCH", "Could not verify the exact revision in the composer",
);

fn button_name(button: &IUIAutomationElement) -> String {
    unsafe { button.CurrentName().map(|name| name.to_string()).unwrap_or_default() }
}

const STOP_LABELS: &[&str] = &["Stop generating", "Stop streaming", "응답 생성 중지", "생성 중지", "응답 중지", "스트리밍 중지"];
const SEND_LABELS: &[&str] = &["Send prompt", "프롬프트 보내기", "프롬프트 전송"];

fn is_send(button: &IUIAutomationElement) -> bool {
    if !visible(button) || !enabled(button) { return false; }
    let name = button_name(button);
    let composer_submit = unsafe { button.CurrentAutomationId().is_ok_and(|id| id == "composer-submit-button") };
    SEND_LABELS.contains(&name.as_str()) || composer_submit && matches!(name.as_str(), "Send" | "보내기" | "전송")
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

struct Automation {
    client: IUIAutomation,
    _apartment: Apartment,
}

impl Automation {
    fn connect() -> windows::core::Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let apartment = Apartment;
            let client: IUIAutomation = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)?;
            let timeouts: IUIAutomation2 = client.cast()?;
            timeouts.SetConnectionTimeout(700)?;
            timeouts.SetTransactionTimeout(1200)?;
            Ok(Self { client, _apartment: apartment })
        }
    }

    fn find(&self, root: &IUIAutomationElement, scope: TreeScope, property: UIA_PROPERTY_ID,
        value: VARIANT) -> windows::core::Result<Vec<IUIAutomationElement>> {
        let condition = unsafe { self.client.CreatePropertyCondition(property, &value)? };
        self.elements(root, scope, &condition)
    }

    fn elements(&self, root: &IUIAutomationElement, scope: TreeScope, condition: &IUIAutomationCondition)
        -> windows::core::Result<Vec<IUIAutomationElement>> {
        unsafe {
            let matches = root.FindAll(scope, condition)?;
            (0..matches.Length()?).map(|index| matches.GetElement(index)).collect()
        }
    }

    fn same(&self, a: &IUIAutomationElement, b: &IUIAutomationElement) -> bool {
        unsafe { self.client.CompareElements(a, b).is_ok_and(|same| same.as_bool()) }
    }

    fn outer_document(&self, document: &IUIAutomationElement, window: &IUIAutomationElement) -> bool {
        let scan = || -> windows::core::Result<bool> { unsafe {
            let walker = self.client.RawViewWalker()?;
            let mut parent = document.clone();
            for _ in 0..32 {
                parent = walker.GetParentElement(&parent)?;
                if self.same(&parent, window) {
                    return Ok(true);
                }
                if parent.CurrentControlType()? == UIA_DocumentControlTypeId {
                    return Ok(false);
                }
            }
            Ok(false)
        } };
        scan().unwrap_or(false)
    }

    fn by_id(&self, root: &IUIAutomationElement, id: &str) -> windows::core::Result<Vec<IUIAutomationElement>> {
        self.find(root, TreeScope_Descendants, UIA_AutomationIdPropertyId, VARIANT::from(BSTR::from(id)))
    }

    fn chrome_windows(&self) -> windows::core::Result<Vec<(HWND, IUIAutomationElement)>> {
        let root = unsafe { self.client.GetRootElement()? };
        Ok(self.find(&root, TreeScope_Children, UIA_ClassNamePropertyId,
            VARIANT::from(BSTR::from("Chrome_WidgetWin_1")))?.into_iter().filter_map(|window| unsafe {
            let hwnd = window.CurrentNativeWindowHandle().ok()?;
            let pid = u32::try_from(window.CurrentProcessId().ok()?).ok()?;
            (!hwnd.is_invalid() && chrome_process(pid)).then_some((hwnd, window))
        }).collect())
    }

    fn matching_window(&self, target: Conversation<'_>) -> Option<(HWND, IUIAutomationElement)> {
        let foreground = unsafe { GetForegroundWindow() };
        let mut other = Vec::new();
        for (hwnd, window) in self.chrome_windows().ok()? {
            if self.document(&window, target).is_some() {
                if hwnd == foreground {
                    return Some((hwnd, window));
                }
                other.push((hwnd, window));
            }
        }
        unique(other.into_iter())
    }

    fn document(&self, window: &IUIAutomationElement, target: Conversation<'_>) -> Option<IUIAutomationElement> {
        let roots = self.by_id(window, "RootWebArea").ok()?;
        let document = unique(roots.into_iter().filter(|candidate| unsafe {
            candidate.CurrentControlType().is_ok_and(|kind| kind == UIA_DocumentControlTypeId)
                && visible(candidate) && self.outer_document(candidate, window)
        }))?;
        // The native pattern getter returns the renderer document URL. The generic value
        // property reports value attributes and is not equivalent on Chromium documents.
        let url = web_url(&value(&document)?)?;
        if conversation(&url) != Some(target) {
            return None;
        }
        // The omnibox can show a pending navigation. Use it only to veto known conflicts.
        if let Ok(bars) = self.by_id(window, "view_1012") {
            if let Some(bar) = unique(bars.into_iter().filter(|bar| self.outer_document(bar, window))) {
                if unsafe { bar.CurrentHasKeyboardFocus().is_ok_and(|focused| focused.as_bool()) } {
                    return None;
                }
                if let Some(address) = value(&bar).filter(|text| !text.is_empty()) {
                    let address = if address.contains("://") { address } else { format!("https://{address}") };
                    if let Some(url) = web_url(&address) {
                        if url.host_str() != Some("chatgpt.com")
                            || (url.path() != "/" && conversation(&url) != Some(target)) {
                            return None;
                        }
                    }
                }
            }
        }
        Some(document)
    }

    fn composer(&self, document: &IUIAutomationElement) -> Option<IUIAutomationElement> {
        unique(self.by_id(document, "prompt-textarea").ok()?.into_iter()
            .filter(|composer| visible(composer) && enabled(composer)))
    }

    fn controls(&self, document: &IUIAutomationElement, labels: &[&str], include_submit_id: bool)
        -> windows::core::Result<Vec<IUIAutomationElement>> {
        unsafe {
            let create = |property, text| self.client.CreatePropertyCondition(property, &VARIANT::from(BSTR::from(text)));
            let mut matches: Vec<_> = labels.iter().map(|label| create(UIA_NamePropertyId, *label).map(Some))
                .collect::<windows::core::Result<_>>()?;
            if include_submit_id {
                matches.push(Some(create(UIA_AutomationIdPropertyId, "composer-submit-button")?));
            }
            let names = self.client.CreateOrConditionFromNativeArray(&matches)?;
            let buttons = self.client.CreatePropertyCondition(UIA_ControlTypePropertyId,
                &VARIANT::from(UIA_ButtonControlTypeId.0))?;
            let controls = self.client.CreateAndCondition(&buttons, &names)?;
            self.elements(document, TreeScope_Descendants, &controls)
        }
    }

    fn generating(&self, document: &IUIAutomationElement) -> Option<bool> {
        Some(self.controls(document, STOP_LABELS, false).ok()?.iter().any(visible))
    }
}

pub(super) fn run(url: &Url, revision: Option<&str>) -> Result<(), BrowserFailure> {
    let Some(target) = conversation(url) else { return open(url); };
    let Ok(uia) = Automation::connect() else {
        open(url)?;
        return if revision.is_some() { Err(UIA_FAILED) } else { Ok(()) };
    };
    let existing = uia.matching_window(target);
    let Some(revision) = revision else {
        if let Some((hwnd, _)) = existing.filter(|(_, window)| uia.document(window, target).is_some()) {
            if unsafe { GetForegroundWindow() } == hwnd {
                return Ok(());
            }
            unsafe {
                if IsIconic(hwnd).as_bool() { let _ = ShowWindowAsync(hwnd, SW_RESTORE); }
                if SetForegroundWindow(hwnd).as_bool() { return Ok(()); }
            }
        }
        return open(url);
    };
    let window = if let Some((_, window)) = existing { window } else {
        open(url)?;
        wait(Instant::now() + Duration::from_secs(15), || uia.matching_window(target))
            .map(|(_, window)| window).ok_or(TARGET_FAILED)?
    };
    submit(&uia, &window, target, revision)
}

fn submit(uia: &Automation, window: &IUIAutomationElement, target: Conversation<'_>, revision: &str)
    -> Result<(), BrowserFailure> {
    let (document, composer, pattern, has_draft) = wait(Instant::now() + Duration::from_secs(30), || {
        let document = uia.document(window, target)?;
        let composer = uia.composer(&document)?;
        let pattern = value_pattern(&composer).ok()?;
        if unsafe { pattern.CurrentIsReadOnly().ok()?.as_bool() } { return None; }
        let has_draft = !composer_text(&composer)?.is_empty() || !value(&composer)?.is_empty();
        if !has_draft && uia.generating(&document)? { return None; }
        let current = uia.document(window, target)?;
        if !uia.same(&document, &current) || !uia.same(&composer, &uia.composer(&current)?) { return None; }
        Some((document, composer, pattern, has_draft))
    }).ok_or(NOT_READY)?;
    if has_draft { return Err(HAS_DRAFT); }

    // Check again at the write boundary. A stale or unreadable draft is never overwritten.
    if !composer_text(&composer).is_some_and(|text| text.is_empty())
        || !value(&composer).is_some_and(|text| text.is_empty()) {
        return Err(HAS_DRAFT);
    }
    let current = uia.document(window, target).ok_or(TARGET_FAILED)?;
    if !uia.same(&document, &current)
        || !uia.composer(&current).is_some_and(|edit| uia.same(&composer, &edit)) {
        return Err(TARGET_FAILED);
    }
    unsafe { pattern.SetValue(&BSTR::from(revision)) }.map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_INPUT", "Chrome rejected the revision input",
    ))?;
    invoke_send(uia, window, target, &document, &composer, revision)
}

fn invoke_send(uia: &Automation, window: &IUIAutomationElement, target: Conversation<'_>,
    document: &IUIAutomationElement, composer: &IUIAutomationElement, revision: &str)
    -> Result<(), BrowserFailure> {
    let mut waiting = MESSAGE_MISMATCH;
    let send = wait(Instant::now() + Duration::from_secs(25), || {
        waiting = TARGET_FAILED;
        let current = uia.document(window, target)?;
        let edit = uia.composer(&current)?;
        if !uia.same(document, &current) || !uia.same(composer, &edit) { return None; }
        waiting = MESSAGE_MISMATCH;
        if !same_text(&composer_text(&edit)?, revision) { return None; }
        waiting = NOT_READY;
        if uia.generating(&current)? { return None; }
        let button = unique(uia.controls(&current, SEND_LABELS, true).ok()?.into_iter().filter(is_send))?;
        let invoke: IUIAutomationInvokePattern = unsafe { button.GetCurrentPatternAs(UIA_InvokePatternId).ok()? };
        let current = uia.document(window, target)?;
        if !uia.same(document, &current) || !uia.same(composer, &uia.composer(&current)?) || !is_send(&button) { return None; }
        waiting = MESSAGE_MISMATCH;
        same_text(&composer_text(&edit)?, revision).then_some(invoke)
    }).ok_or(waiting)?;
    unsafe { send.Invoke() }.map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_SUBMIT", "Chrome did not confirm Send invocation",
    ))
}

#[cfg(test)]
mod tests {
    use super::same_text;

    #[test]
    fn composer_readback_preserves_spaces_unicode_and_terminal_breaks() {
        assert!(same_text("  exact  ", "  exact  "));
        assert!(same_text("hello\r\n\r\n  세계\n", "hello\n\n  세계\n"));
        assert!(!same_text("revision\n", "revision"));
        assert!(!same_text("revision", " revision"));
        assert!(!same_text("revision\0", "revision"));
    }
}
