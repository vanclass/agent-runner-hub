mod primary;
mod registration;
pub use registration::Baseline;
pub(crate) use primary::track_chrome_windows;

use super::{conversation, web_url, BrowserActionOutcome, BrowserFailure};
use crate::window_activation::{self, ACTIVATION_WAIT};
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
            WindowsAndMessaging::{GetForegroundWindow, IsIconic, IsWindow, IsWindowVisible, ShowWindowAsync, SW_SHOWNOACTIVATE},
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
    ).at("direct_launch", "not_found"))?;
    // A normal Chrome command line delegates to its running instance when applicable.
    Command::new(path).arg(url.as_str()).spawn().map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_LAUNCH", "Windows could not start Chrome for the configured URL",
    ).at("direct_launch", "rejected"))?;
    Ok(())
}

fn chrome_process(pid: u32) -> Option<bool> {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return None;
        };
        let mut path = [0u16; 1024];
        let mut size = path.len() as u32;
        let queried = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut size);
        let _ = CloseHandle(process);
        queried.ok()?;
        Some(Path::new(&OsString::from_wide(&path[..size as usize])).file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("chrome.exe")))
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

fn range_text(composer: &IUIAutomationElement) -> Option<String> {
    unsafe {
        let pattern: IUIAutomationTextPattern = composer.GetCurrentPatternAs(UIA_TextPatternId).ok()?;
        let text = pattern.DocumentRange().ok()?.GetText(-1).ok()?;
        String::try_from(&text).ok()
    }
}

fn empty_composer(value: &str, read_range: impl FnOnce() -> Option<String>) -> bool {
    // Chrome can expose the empty editor's placeholder line break as text.
    value.is_empty() || (matches!(value, "\n" | "\r\n")
        && read_range().is_some_and(|text| matches!(text.as_str(), "" | "\n" | "\r\n")))
}

fn wait<T>(deadline: Instant, observe: impl FnMut() -> Option<T>) -> Option<T> {
    poll(deadline, observe).filter(|_| Instant::now() < deadline)
}

fn poll<T>(deadline: Instant, mut observe: impl FnMut() -> Option<T>) -> Option<T> {
    while Instant::now() < deadline {
        if let Some(observed) = observe() {
            return Some(observed);
        }
        thread::sleep(Duration::from_millis(140).min(deadline.saturating_duration_since(Instant::now())));
    }
    None
}

fn activate_window(hwnd: HWND, deadline: Instant) -> bool {
    if unsafe { IsIconic(hwnd).as_bool() }
        && (!unsafe { ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE).as_bool() }
            || window_activation::wait_until_restored(hwnd.0, deadline).is_err()) {
        return false;
    }
    window_activation::activate(hwnd.0, deadline).is_ok()
}

fn foreground_matches(hwnd: HWND) -> Option<bool> {
    let foreground = unsafe { GetForegroundWindow() };
    if !unsafe { IsWindow(Some(hwnd)).as_bool() } { return Some(false); }
    (!foreground.is_invalid()).then_some(foreground == hwnd)
}

fn is_target(observed: &Url, target: &Url) -> bool {
    match conversation(target) {
        Some(chat) => conversation(observed) == Some(chat),
        None => observed == target,
    }
}

fn displayed_address_matches(address: &str, target: &Url) -> Option<bool> {
    if address.is_empty() || address.starts_with("about:") || address.starts_with("view-source:")
        || ["chrome://", "chrome-extension://", "devtools://", "file://", "data:"]
            .iter().any(|prefix| address.starts_with(prefix)) {
        return Some(false);
    }
    if address.contains('…') { return None; }
    let explicit_scheme = address.starts_with("http://") || address.starts_with("https://");
    let url = if explicit_scheme { web_url(address)? } else { web_url(&format!("https://{address}"))? };
    let host = |url: &Url| url.host_str().map(|host| host.trim_start_matches("www.").to_owned());
    if host(&url) != host(target) { return Some(false); }
    // Chrome may hide the scheme, trivial subdomain, or path. Check the loaded URL
    // when the displayed text cannot distinguish these from the configured destination.
    if (explicit_scheme || conversation(target).is_some()) && is_target(&url, target) {
        return Some(true);
    }
    let same_location = url.path() == target.path() && url.query() == target.query()
        && url.fragment() == target.fragment();
    if (url.path() == "/" && target.path() != "/")
        || (same_location && (!explicit_scheme || url.host_str() != target.host_str())) {
        return None;
    }
    Some(false)
}

fn selected_address_matches(
    address: &str,
    editing: bool,
    target: &Url,
    renderer_matches: impl FnOnce() -> Option<bool>,
) -> Option<bool> {
    if !editing && temporary_address(address) { return None; }
    let displayed = displayed_address_matches(address, target);
    if !editing {
        return displayed.or_else(renderer_matches);
    }
    if address.is_empty() {
        return renderer_matches();
    }
    // Nonempty focused text may be an uncommitted navigation.
    if displayed == Some(true) {
        return renderer_matches().filter(|matches| *matches);
    }
    None
}

fn temporary_address(address: &str) -> bool {
    matches!(address, "" | "about:blank") || address.starts_with("chrome-error:")
}

const UIA_FAILED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_UIA", "Windows UI Automation could not be initialized",
).at("automation", "unavailable");
const TARGET_FAILED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_TARGET", "Could not verify the active Chrome destination",
);
const DOCUMENT_NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_DOCUMENT", "Chrome did not expose the active conversation document",
).at("renderer", "not_ready");
const NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_READY", "The conversation composer did not become ready",
).at("composer", "not_ready");
const CONVERSATION_NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_READY", "The conversation did not expose an available composer action",
).at("composer", "action_unavailable");
const RESPONSE_GENERATING: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_READY", "The conversation is still generating a response",
).at("composer", "generating");
const FOCUS_NOT_ACQUIRED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_FOCUS", "The conversation composer did not acquire keyboard focus",
).at("focus", "not_acquired");
const FOCUS_REJECTED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_FOCUS", "Chrome rejected the composer focus request",
).at("focus", "rejected");
const HAS_DRAFT: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_DRAFT", "The conversation already contains a draft",
).at("revision_entry", "draft");
const SEND_NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_SEND_READY", "The conversation Send button did not become available and enabled",
).at("send", "not_ready");
const INPUT_NOT_OBSERVED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_SEND_READY", "Chrome did not expose composer content after revision entry",
).at("revision_entry", "not_observed");
const SEND_AMBIGUOUS: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_SEND_READY", "Chrome exposed multiple enabled Send buttons",
).at("send", "ambiguous");

const SEND_LABELS: &[&str] = &["Send prompt", "프롬프트 보내기", "프롬프트 전송", "Send", "보내기", "전송"];
const DISCOVERY_WAIT: Duration = Duration::from_secs(15);
const COMPOSER_WAIT: Duration = Duration::from_secs(30);
const SEND_WAIT: Duration = Duration::from_secs(35);
const SELECTION_WAIT: Duration = Duration::from_millis(1200);

fn composer_action_ready(name: &BSTR, is_enabled: impl FnOnce() -> bool) -> Result<bool, BrowserFailure> {
    if *name == "중지" {
        return Err(RESPONSE_GENERATING);
    }
    let accepts_input = *name == "Start Voice" || *name == "음성 대화 시작"
        || SEND_LABELS.iter().any(|label| *name == *label);
    Ok(accepts_input && is_enabled())
}

fn chrome_pid(hwnd: HWND) -> Result<Option<u32>, ()> {
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetWindowThreadProcessId};
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() { return Ok(None); }
        let mut class = [0; 256];
        let length = GetClassNameW(hwnd, &mut class);
        if length == 0 { return Err(()); }
        if !class[..length as usize].iter().copied().eq("Chrome_WidgetWin_1".encode_utf16()) {
            return Ok(None);
        }
        let mut pid = 0;
        if GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0 { return Err(()); }
        Ok(chrome_process(pid).ok_or(())?.then_some(pid))
    }
}

fn chrome_handles() -> Option<Vec<(HWND, u32)>> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> windows::core::BOOL {
        let handles = &mut *(data.0 as *mut Vec<(HWND, u32)>);
        match chrome_pid(hwnd) {
            Ok(Some(pid)) => handles.push((hwnd, pid)),
            Ok(None) => (),
            Err(()) => return false.into(),
        }
        true.into()
    }

    let mut handles: Vec<(HWND, u32)> = Vec::new();
    unsafe { EnumWindows(Some(collect), LPARAM(&mut handles as *mut _ as isize)).ok()?; }
    handles.sort_by_key(|(hwnd, _)| hwnd.0);
    Some(handles)
}

fn selected(tab: &IUIAutomationSelectionItemPattern) -> Option<bool> {
    unsafe { Some(tab.CurrentIsSelected().ok()?.as_bool()) }
}

struct ChromeTab {
    element: IUIAutomationElement,
    selection: IUIAutomationSelectionItemPattern,
}

fn find_match<T>(tabs: Vec<T>, deadline: Instant, mut inspect: impl FnMut(&T) -> Option<bool>) -> Option<T> {
    tabs.into_iter().take_while(|_| Instant::now() < deadline)
        .find(|tab| inspect(tab) == Some(true) && Instant::now() < deadline)
}

fn reuse_or_open<W, T>(action: Option<super::BrowserAction>, activated: Option<W>,
    scan: impl FnOnce(W) -> Option<T>, open: impl FnOnce() -> Result<T, BrowserFailure>)
    -> Result<T, BrowserFailure> {
    if action != Some(super::BrowserAction::OpenNewTab) {
        if let Some(tab) = activated.and_then(scan) { return Ok(tab); }
    }
    open()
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
    probe_until: std::cell::Cell<Option<Instant>>,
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
            Ok(Self { client, _apartment: apartment, probe_until: Default::default() })
        }
    }

    fn limit_probe_calls(&self) -> Result<(), &'static str> {
        let limits: IUIAutomation2 = self.client.cast().map_err(|_| "incomplete")?;
        unsafe {
            // Windows UI Automation rejects either timeout below 50 ms.
            const PROBE_TIMEOUT_MS: u32 = 50;
            limits.SetConnectionTimeout(PROBE_TIMEOUT_MS).map_err(|_| "incomplete")?;
            limits.SetTransactionTimeout(PROBE_TIMEOUT_MS).map_err(|_| "incomplete")?;
        }
        Ok(())
    }

    fn in_budget(&self) -> bool {
        self.probe_until.get().is_none_or(|until| Instant::now() < until)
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
            (0..matches.Length()?).map(|index| {
                if !self.in_budget() { return Err(windows::core::Error::empty()); }
                matches.GetElement(index)
            }).collect()
        }
    }

    fn compare(&self, a: &IUIAutomationElement, b: &IUIAutomationElement) -> Option<bool> {
        unsafe { self.client.CompareElements(a, b).ok().map(|same| same.as_bool()) }
    }

    fn native_branch(&self, element: &IUIAutomationElement, window: &IUIAutomationElement,
        toolbar_only: bool) -> Option<bool> {
        unsafe {
            let walker = self.client.RawViewWalker().ok()?;
            let mut parent = element.clone();
            let mut toolbar = false;
            for _ in 0..32 {
                if !self.in_budget() { return None; }
                parent = walker.GetParentElement(&parent).ok()?;
                if self.client.CompareElements(&parent, window).ok()?.as_bool() {
                    return Some(!toolbar_only || toolbar);
                }
                let kind = parent.CurrentControlType().ok()?;
                if kind == UIA_DocumentControlTypeId {
                    return Some(false);
                }
                toolbar |= kind == UIA_ToolBarControlTypeId;
            }
            None
        }
    }

    fn controls_of_type(&self, root: &IUIAutomationElement, kind: UIA_CONTROLTYPE_ID)
        -> windows::core::Result<Vec<IUIAutomationElement>> {
        self.find(root, TreeScope_Descendants, UIA_ControlTypePropertyId, VARIANT::from(kind.0))
    }

    fn chrome_window(&self, hwnd: HWND, pid: u32) -> Option<IUIAutomationElement> {
        let window = unsafe { self.client.ElementFromHandle(hwnd).ok()? };
        if unsafe { window.CurrentNativeWindowHandle().ok()? } != hwnd
            || unsafe { window.CurrentProcessId().ok()? } as u32 != pid {
            return None;
        }
        Some(window)
    }

    fn chrome_windows(&self) -> Option<Vec<(HWND, IUIAutomationElement)>> {
        chrome_handles()?.into_iter().map(|(hwnd, pid)| {
            Some((hwnd, self.chrome_window(hwnd, pid)?))
        }).collect()
    }

    fn selected_tab_condition(&self) -> Result<IUIAutomationCondition, &'static str> {
        unsafe {
            let tabs = self.client.CreatePropertyCondition(UIA_ControlTypePropertyId,
                &VARIANT::from(UIA_TabItemControlTypeId.0)).map_err(|_| "incomplete")?;
            let active = self.client.CreatePropertyCondition(UIA_SelectionItemIsSelectedPropertyId,
                &VARIANT::from(true)).map_err(|_| "incomplete")?;
            self.client.CreateAndCondition(&tabs, &active).map_err(|_| "incomplete")
        }
    }

    fn selected_tab(&self, window: &IUIAutomationElement) -> Result<ChromeTab, &'static str> {
        let elements = self.elements(window, TreeScope_Descendants, &self.selected_tab_condition()?)
            .map_err(|_| "incomplete")?;
        self.unique_native_tab(window, elements)
    }

    fn unique_native_tab(&self, window: &IUIAutomationElement, elements: Vec<IUIAutomationElement>)
        -> Result<ChromeTab, &'static str> {
        let mut active = None;
        for element in elements {
            if !self.in_budget() { return Err("incomplete"); }
            if !self.native_branch(&element, window, false).ok_or("incomplete")? { continue; }
            let selection = unsafe { element.GetCurrentPatternAs(UIA_SelectionItemPatternId) }
                .map_err(|_| "incomplete")?;
            if active.replace(ChromeTab { element, selection }).is_some() { return Err("ambiguous"); }
        }
        active.ok_or("incomplete")
    }

    fn selected_destination(&self, hwnd: HWND, url: &Url, ordinary_open: bool, obs: &mut Observation)
        -> Result<Destination, &'static str> {
        obs.check = "foreground";
        let pid = chrome_pid(hwnd).ok().flatten().ok_or("incomplete")?;
        obs.check = "window";
        let window = self.chrome_window(hwnd, pid).ok_or("incomplete")?;
        obs.window = Some(true);
        obs.check = "unique_tab";
        let tab = self.selected_tab(&window)?;
        obs.check = "address_bar";
        let (address, editing) = self.omnibox(&window).ok_or("incomplete")?;
        obs.address = displayed_address_matches(&address, url);
        obs.check = "documents";
        let candidates = self.controls_of_type(&window, UIA_DocumentControlTypeId).map_err(|_| "incomplete")?;
        let documents = self.native_documents(obs, &window, candidates).ok_or("incomplete")?;
        if obs.check != "empty_host" {
            obs.check = if editing { "editing" } else if temporary_address(&address) || obs.address == Some(false) {
                "address"
            } else if documents.is_empty() { "empty_set" } else { "page" };
        }
        let request_pending = destination_evidence(&address, editing, url, documents.iter().map(value), ordinary_open)?;
        obs.page = (!request_pending).then_some(true);
        obs.check = "selection";
        obs.selected = selected(&tab.selection);
        require_match(obs.selected, "incomplete")?;
        Ok(Destination { hwnd, window, tab, request_pending })
    }

    fn primary_window(&self) -> Option<(HWND, IUIAutomationElement)> {
        let windows = self.chrome_windows()?;
        let handles: Vec<_> = windows.iter().map(|(h, _)| h.0 as usize).collect();
        let chosen = primary::select(&handles)?;
        windows.into_iter().find(|(hwnd, _)| hwnd.0 as usize == chosen)
    }

    fn visible_documents(&self, window: &IUIAutomationElement) -> Option<Vec<IUIAutomationElement>> {
        self.native_documents(&mut Observation::default(), window, self.controls_of_type(window, UIA_DocumentControlTypeId).ok()?)
    }

    fn native_documents(&self, obs: &mut Observation, window: &IUIAutomationElement, candidates: Vec<IUIAutomationElement>)
        -> Option<Vec<IUIAutomationElement>> {
        let mut documents = Vec::new();
        obs.raw = Some(candidates.len());
        for document in candidates {
            if !self.in_budget() { return None; }
            if !unsafe { document.CurrentIsOffscreen().ok()?.as_bool() }
                && self.native_branch(&document, window, false)? {
                documents.push(document);
            }
        }
        // An unpopulated native host can appear as a Document before Chrome
        // attaches the web tree. Never take a sibling page as its renderer.
        for (index, document) in documents.iter().enumerate() {
            if !self.in_budget() { return None; }
            if unsafe { document.CurrentClassName().ok()? } == "ContentsWebView"
                && value(document).is_none_or(|raw| raw.is_empty()) {
                obs.check = "empty_host";
                if !only_ancillary_siblings(&documents, index, value) { return None; }
                obs.eligible = Some(0);
                return Some(Vec::new());
            }
        }
        Some(documents)
    }

    fn address_bar(&self, window: &IUIAutomationElement) -> Option<IUIAutomationElement> {
        self.toolbar_edit(window, self.controls_of_type(window, UIA_EditControlTypeId).ok()?)
    }

    fn toolbar_edit(&self, window: &IUIAutomationElement, edits: Vec<IUIAutomationElement>)
        -> Option<IUIAutomationElement> {
        let mut bar = None;
        for edit in edits {
            if !self.in_budget() { return None; }
            if self.native_branch(&edit, window, true)? && bar.replace(edit).is_some() { return None; }
        }
        bar
    }

    fn omnibox(&self, window: &IUIAutomationElement) -> Option<(String, bool)> {
        let bar = self.address_bar(window)?;
        Some((value(&bar)?, unsafe { bar.CurrentHasKeyboardFocus().ok()?.as_bool() }))
    }

    fn address_matches(&self, window: &IUIAutomationElement, target: &Url) -> Option<bool> {
        let (address, editing) = self.omnibox(window)?;
        selected_address_matches(&address, editing, target, || {
            renderer_matches(self.visible_documents(window)?.iter().map(value), target)
        })
    }

    fn native_tab(&self, window: &IUIAutomationElement, element: IUIAutomationElement) -> Option<ChromeTab> {
        if !self.native_branch(&element, window, false)? { return None; }
        let selection = unsafe { element.GetCurrentPatternAs(UIA_SelectionItemPatternId).ok()? };
        Some(ChromeTab { element, selection })
    }

    fn scan_tabs(&self, window: &IUIAutomationElement, target: &Url, retry: bool) -> Option<ChromeTab> {
        let matches = || {
            if !retry { return self.address_matches(window, target); }
            // A prior launch can leave a tab showing the request without a usable page.
            let (address, editing) = self.omnibox(window)?;
            retry_match(&address, editing, target, || self.visible_documents(window), value)
        };
        let deadline = Instant::now() + DISCOVERY_WAIT;
        let mut candidates = Vec::new();
        for element in self.controls_of_type(window, UIA_TabItemControlTypeId).ok()? {
            if Instant::now() >= deadline { return None; }
            let Some(tab) = self.native_tab(window, element) else { continue; };
            match selected(&tab.selection) {
                Some(true) if matches() == Some(true)
                    && selected(&tab.selection) == Some(true) && Instant::now() < deadline => return Some(tab),
                Some(false) => candidates.push(tab),
                _ => continue,
            }
        }
        find_match(candidates, deadline, |tab| {
            unsafe { tab.selection.Select().ok()?; }
            wait(deadline.min(Instant::now() + SELECTION_WAIT), || {
                (selected(&tab.selection) == Some(true)).then_some(())
            })?;
            Some(matches()? && selected(&tab.selection)?)
        })
    }

    fn composer(&self, document: &IUIAutomationElement) -> Option<(IUIAutomationElement, IUIAutomationValuePattern)> {
        let mut editors = Vec::new();
        for edit in self.controls_of_type(document, UIA_EditControlTypeId).ok()? {
            unsafe {
                if edit.CurrentIsOffscreen().ok()?.as_bool() || !edit.CurrentIsEnabled().ok()?.as_bool() {
                    continue;
                }
                let pattern = value_pattern(&edit).ok()?;
                if !pattern.CurrentIsReadOnly().ok()?.as_bool() {
                    editors.push((edit.CurrentAutomationId().ok()?, edit, pattern));
                }
            }
        }
        let (id, edit, pattern) = if editors.len() == 1 {
            editors.pop()?
        } else {
            unique(editors.into_iter().filter(|(id, _, _)| id == "prompt-textarea"))?
        };
        (id != "pending-conversation-input").then_some((edit, pattern))
    }

    fn conversation_ready(&self, edit: &IUIAutomationElement) -> Result<(), BrowserFailure> {
        let name = unsafe { edit.CurrentName() }.map_err(|_| NOT_READY)?;
        let id = unsafe { edit.CurrentAutomationId() }.map_err(|_| NOT_READY)?;
        // Require a positive readiness signal for the observed conversation composer.
        // Other layouts retain the existing writable-editor path.
        if !id.is_empty() || !(name == "Ask ChatGPT" || name == "ChatGPT에게 물어보세요") {
            return Ok(());
        }
        let parent = unsafe { self.client.RawViewWalker().and_then(|walker| walker.GetParentElement(edit)) }
            .map_err(|_| CONVERSATION_NOT_READY)?;
        let buttons = self.controls_of_type(&parent, UIA_ButtonControlTypeId)
            .map_err(|_| CONVERSATION_NOT_READY)?;
        let mut ready = false;
        for button in buttons.iter().filter(|button| visible(button)) {
            let name = unsafe { button.CurrentName() }.map_err(|_| CONVERSATION_NOT_READY)?;
            ready |= composer_action_ready(&name, || enabled(button))?;
        }
        ready.then_some(()).ok_or(CONVERSATION_NOT_READY)
    }

    // The outer failure follows the polling rules. Ambiguity is terminal
    // even though it is not a destination interruption.
    fn observe_send(&self, destination: &Destination, composer: Composer, revision: &str, saw_content: &mut bool, obs: &mut Observation)
        -> Result<Result<IUIAutomationInvokePattern, BrowserFailure>, BrowserFailure> {
        let (document, edit, pattern) = composer;
        check_focus(&edit, obs)?;
        obs.check = "content";
        let content = composer_has_content(&edit, &pattern)
            .map_err(|_| BrowserFailure::interrupt("revision_entry", "incomplete"))?;
        if !content {
            return if *saw_content { Err(BrowserFailure::interrupt("revision_entry", "empty")) } else { Err(INPUT_NOT_OBSERVED) };
        }
        require_revision(&pattern, revision)?;
        *saw_content = true;
        obs.check = "buttons";
        let buttons = self.enabled_send(&document).map_err(|_| BrowserFailure::interrupt("send", "incomplete"))?;
        let button = match buttons.as_slice() {
            [] => return Err(SEND_NOT_READY),
            [button] => button,
            _ => return Ok(Err(SEND_AMBIGUOUS)),
        };
        obs.check = "pattern";
        let invoke = unsafe { button.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) }
            .map_err(|_| SEND_NOT_READY)?;
        obs.check = "content";
        require_revision(&pattern, revision)?;
        obs.check = "enabled";
        let enabled = unsafe { button.CurrentIsEnabled() }.ok().map(|value| value.as_bool());
        require_match(enabled, "not_enabled").map_err(|why| BrowserFailure::interrupt("send", why))?;
        check_focus(&edit, obs)?;
        destination.observe_active(obs).map_err(|why| BrowserFailure::interrupt("send", why))?;
        Ok(Ok(invoke))
    }

    fn enabled_send(&self, document: &IUIAutomationElement)
        -> Result<Vec<IUIAutomationElement>, BrowserFailure> {
        let mut enabled = Vec::new();
        for button in self.send_buttons(document).map_err(|_| SEND_NOT_READY)? {
            if !unsafe { button.CurrentIsOffscreen() }.map_err(|_| SEND_NOT_READY)?.as_bool()
                && unsafe { button.CurrentIsEnabled() }.map_err(|_| SEND_NOT_READY)?.as_bool() {
                enabled.push(button);
            }
        }
        Ok(enabled)
    }

    fn send_buttons(&self, document: &IUIAutomationElement)
        -> windows::core::Result<Vec<IUIAutomationElement>> {
        unsafe {
            let matches: Vec<_> = SEND_LABELS.iter().map(|label| {
                self.client.CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(BSTR::from(*label))).map(Some)
            }).collect::<windows::core::Result<_>>()?;
            let names = self.client.CreateOrConditionFromNativeArray(&matches)?;
            let buttons = self.client.CreatePropertyCondition(UIA_ControlTypePropertyId,
                &VARIANT::from(UIA_ButtonControlTypeId.0))?;
            let controls = self.client.CreateAndCondition(&buttons, &names)?;
            self.elements(document, TreeScope_Descendants, &controls)
        }
    }

}

fn only_ancillary_siblings<T>(documents: &[T], host: usize, read: impl Fn(&T) -> Option<String>) -> bool {
    documents.iter().enumerate().all(|(index, doc)| {
        index == host || read(doc).as_deref().is_some_and(ancillary_document)
    })
}

fn ancillary_document(raw: &str) -> bool {
    matches!(raw, "chrome://find/" | "chrome://read-later.top-chrome/")
}

#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
struct Observation {
    check: &'static str,
    document: bool,
    editor: bool,
    raw: Option<usize>,
    eligible: Option<usize>,
    foreground: Option<bool>,
    window: Option<bool>,
    selected: Option<bool>,
    tab: Option<bool>,
    address: Option<bool>,
    page: Option<bool>,
    retained: Option<bool>,
    focus: Option<bool>,
}

#[derive(Debug, Default, serde::Serialize)]
pub(super) struct Evidence {
    phase: &'static str,
    last: Option<Observation>,
    terminal: Observation,
    follow: Option<Observation>,
    recovery: &'static str,
}

fn submission_document<T>(obs: &mut Observation, address: &str, editing: bool, target: &Url,
    mut documents: impl Iterator<Item = T>, renderer_url: impl Fn(&T) -> Option<String>) -> Result<T, &'static str> {
    let empty_host = obs.check == "empty_host";
    obs.check = "editing";
    if editing { return Err("editing"); }
    obs.check = "conversation";
    if conversation(target).is_none() { return Err("identity_mismatch"); }
    let collapsed = matches!(address, "chatgpt.com" | "chatgpt.com/" | "https://chatgpt.com" | "https://chatgpt.com/");
    let temporary = temporary_address(address);
    if !collapsed && !temporary {
        obs.check = "address";
        obs.address = displayed_address_matches(address, target);
        require_match(obs.address, "identity_mismatch")?;
    }
    let mut count = 0;
    let mut ancillary = false;
    let mut matching = None;
    while let Some(document) = documents.next() {
        obs.check = "page";
        let raw = renderer_url(&document).ok_or("incomplete")?;
        if ancillary_document(&raw) { ancillary = true; continue; }
        count += 1;
        if temporary_address(&raw) { return Err("incomplete"); }
        let loaded = Url::parse(&raw).map_err(|_| "incomplete")?;
        if !loaded.username().is_empty() || loaded.password().is_some()
            || !is_target(&loaded, target) {
            obs.page = Some(false);
            if documents.size_hint().1 == Some(0) { obs.eligible = Some(count); }
            return Err("identity_mismatch");
        }
        obs.check = "unique_page";
        if matching.replace(document).is_some() {
            if documents.size_hint().1 == Some(0) { obs.eligible = Some(count); }
            return Err("ambiguous");
        }
    }
    obs.eligible = Some(count);
    if matching.is_some() { obs.page = Some(true); }
    else { obs.check = if ancillary { "ancillary_only" } else if empty_host { "empty_host" } else { "empty_set" }; }
    if temporary {
        obs.check = "address";
        return Err("incomplete");
    }
    matching.ok_or("missing")
}

fn retry_match<T>(address: &str, editing: bool, target: &Url,
    documents: impl FnOnce() -> Option<Vec<T>>, renderer_url: impl Fn(&T) -> Option<String>) -> Option<bool> {
    if editing || temporary_address(address) || displayed_address_matches(address, target) == Some(false) {
        return Some(false);
    }
    submission_document(&mut Observation::default(), address, editing, target,
        documents()?.into_iter(), renderer_url).ok().map(|_| true)
}

fn renderer_matches(documents: impl ExactSizeIterator<Item = Option<String>>, target: &Url) -> Option<bool> {
    let single = documents.len() == 1;
    let mut page = None;
    for document in documents {
        let raw = document?;
        if ancillary_document(&raw) { continue; }
        if page.replace(web_url(&raw)?).is_some() { return None; }
    }
    // Only a lone renderer can establish a negative result during discovery.
    let matches = is_target(&page?, target);
    (matches || single).then_some(matches)
}

fn require_match(observation: Option<bool>, mismatch: &'static str) -> Result<(), &'static str> {
    match observation {
        Some(true) => Ok(()),
        Some(false) => Err(mismatch),
        None => Err("incomplete"),
    }
}

struct Destination {
    hwnd: HWND,
    window: IUIAutomationElement,
    tab: ChromeTab,
    request_pending: bool,
}

impl Destination {
    fn active(&self) -> Result<(), &'static str> {
        self.observe_active(&mut Observation::default())
    }

    fn observe_active(&self, obs: &mut Observation) -> Result<(), &'static str> {
        obs.check = "foreground";
        obs.foreground = foreground_matches(self.hwnd);
        require_match(obs.foreground, "departed")?;
        obs.check = "selection";
        obs.selected = selected(&self.tab.selection);
        require_match(obs.selected, "departed")
    }

    fn current_window(&self, uia: &Automation, obs: &mut Observation) -> Result<IUIAutomationElement, &'static str> {
        self.observe_active(obs)?;
        obs.check = "window";
        let current = unsafe { uia.client.ElementFromHandle(self.hwnd) }.map_err(|_| "incomplete")?;
        obs.window = uia.compare(&self.window, &current);
        require_match(obs.window, "identity_mismatch")?;
        Ok(current)
    }

    // One window traversal still sees competing native tabs, toolbar edits and
    // renderers. Reading just the pinned elements cannot exclude a second match.
    fn submission_page(&self, uia: &Automation, obs: &mut Observation)
        -> Result<(String, bool, Vec<IUIAutomationElement>), &'static str> {
        let window = self.current_window(uia, obs)?;
        obs.check = "traversal";
        let control = |kind: UIA_CONTROLTYPE_ID| unsafe {
            uia.client.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(kind.0))
                .map_err(|_| "incomplete")
        };
        let conditions = [Some(uia.selected_tab_condition()?), Some(control(UIA_EditControlTypeId)?),
            Some(control(UIA_DocumentControlTypeId)?)];
        let condition = unsafe { uia.client.CreateOrConditionFromNativeArray(&conditions) }
            .map_err(|_| "incomplete")?;
        let mut tabs = Vec::new();
        let mut edits = Vec::new();
        let mut documents = Vec::new();
        for element in uia.elements(&window, TreeScope_Descendants, &condition).map_err(|_| "incomplete")? {
            if !uia.in_budget() { return Err("incomplete"); }
            let kind = unsafe { element.CurrentControlType() }.map_err(|_| "incomplete")?;
            if kind == UIA_TabItemControlTypeId {
                tabs.push(element);
            } else if kind == UIA_EditControlTypeId {
                edits.push(element);
            } else if kind == UIA_DocumentControlTypeId {
                documents.push(element);
            } else {
                return Err("incomplete");
            }
        }
        obs.raw = Some(documents.len());
        obs.check = "unique_tab";
        let tab = uia.unique_native_tab(&window, tabs)?;
        obs.check = "tab";
        obs.tab = uia.compare(&self.tab.element, &tab.element);
        require_match(obs.tab, "departed")?;
        self.observe_active(obs)?;
        obs.check = "address_bar";
        let bar = uia.toolbar_edit(&window, edits).ok_or("incomplete")?;
        let address = value(&bar).ok_or("incomplete")?;
        let editing = focused(&bar).ok_or("incomplete")?;
        obs.check = "documents";
        let documents = uia.native_documents(obs, &window, documents).ok_or("incomplete")?;
        Ok((address, editing, documents))
    }

    fn verify(&self, uia: &Automation) -> Result<(), &'static str> {
        let tab = uia.selected_tab(&self.current_window(uia, &mut Observation::default())?)?;
        require_match(uia.compare(&self.tab.element, &tab.element), "departed")?;
        self.active()
    }
}

// Keep a terminal observation even if it finished late. A late success is still a timeout.
fn wait_for_confirmation<T>(stage: &'static str, deadline: Instant,
    observe: impl FnMut() -> Option<Result<T, &'static str>>) -> Result<T, BrowserFailure> {
    match poll(deadline, observe) {
        Some(Ok(value)) if Instant::now() < deadline => Ok(value),
        Some(Err(condition)) => Err(BrowserFailure::interrupt(stage, condition)),
        _ => Err(BrowserFailure::interrupt(stage, "timeout")),
    }
}

fn dispatch(uia: &Automation, url: &Url, route: &mut &'static str, ordinary_open: bool)
    -> Result<Destination, BrowserFailure> {
    *route = "none";
    open(url)?;
    *route = "dispatched";
    let deadline = Instant::now() + DISCOVERY_WAIT;
    let mut terminal = Observation::default();
    wait_for_submission("destination", deadline, || {
        // Chrome may deliver the launch to a different window from the primary.
        let hwnd = unsafe { GetForegroundWindow() };
        terminal = Observation::default();
        let destination = uia.selected_destination(hwnd, url, ordinary_open, &mut terminal)
            .map_err(|why| TARGET_FAILED.at("destination", why))?;
        terminal.check = "foreground";
        terminal.foreground = foreground_matches(hwnd);
        if terminal.foreground != Some(true) {
            return Err(TARGET_FAILED.at("destination", "incomplete"));
        }
        Ok(destination)
    }).map_err(|mut failure| {
        failure.diagnostic.evidence = Some(Box::new(Evidence { phase: "pre", terminal, ..Default::default() }));
        failure
    })
}

// Return whether the selected tab has a verified request still awaiting its page.
// Only ordinary navigation can carry a lone blank renderer through a redirect.
fn destination_evidence(address: &str, editing: bool, target: &Url,
    documents: impl ExactSizeIterator<Item = Option<String>>, ordinary_open: bool) -> Result<bool, &'static str> {
    if editing { return Err("editing"); }
    if temporary_address(address) { return Err("incomplete"); }
    if displayed_address_matches(address, target) == Some(false) {
        return Err("navigation_mismatch");
    }
    let mut matched = false;
    let mut pages = documents.filter(|raw| !raw.as_deref().is_some_and(ancillary_document)).peekable();
    while let Some(raw) = pages.next() {
        let raw = raw.ok_or("incomplete")?;
        if ordinary_open && !matched && raw == "about:blank" && pages.peek().is_none() && bar_agrees(address, target) {
            return Ok(true);
        }
        if temporary_address(&raw) { return Err("incomplete"); }
        let page = web_url(&raw).ok_or("incomplete")?;
        if !is_target(&page, target) { return Err("navigation_mismatch"); }
        if matched { return Err("ambiguous"); }
        matched = true;
    }
    if matched { return Ok(false); }
    // An exact request can pin the tab while only ancillary Chrome UI is visible.
    // Submission still requires a unique matching renderer.
    if bar_agrees(address, target) { return Ok(true); }
    Err("incomplete")
}

fn bar_agrees(address: &str, url: &Url) -> bool {
    displayed_address_matches(address, url) == Some(true)
        || url.as_str().split_once("://").is_some_and(|(_, rest)| {
            let bare = rest.strip_prefix("www.").unwrap_or(rest);
            [rest, bare].iter().any(|s| address == *s || s.strip_suffix('/') == Some(address))
        })
}

fn navigation_matches(target: &Url, address: &str, page: &Url, saw_request: bool) -> bool {
    if temporary_address(address) || displayed_address_matches(address, page) == Some(false) {
        return false;
    }
    is_target(page, target) || (saw_request && bar_agrees(address, page))
}

// The bar may show the request before a redirect commits. A final URL alone
// cannot link an unrelated page to this navigation.
fn confirm_open(uia: &Automation, destination: &Destination, url: &Url) -> Result<(), BrowserFailure> {
    let window = &destination.window;
    let mut requested = destination.request_pending;
    let mut loaded = None;
    wait_for_confirmation("navigation", Instant::now() + DISCOVERY_WAIT, || {
        match destination.verify(uia) {
            Ok(()) => (),
            Err("incomplete") => return None,
            Err(condition) => return Some(Err(condition)),
        }
        let (address, editing) = uia.omnibox(window)?;
        if editing { return Some(Err("editing")); }
        let documents = uia.visible_documents(window)?;
        let mut page = None;
        for document in documents {
            let raw = value(&document)?;
            if ancillary_document(&raw) { continue; }
            if temporary_address(&raw) && loaded.is_none() { continue; }
            let Some(url) = web_url(&raw) else { return Some(Err("incomplete")); };
            if page.replace((document, url)).is_some() { return Some(Err("ambiguous")); }
        }
        let Some((document, page)) = page else {
            requested |= bar_agrees(&address, url);
            return if loaded.is_some() { Some(Err("missing")) } else { None };
        };
        if !navigation_matches(url, &address, &page, requested) { return Some(Err("navigation_mismatch")); }
        if let Some(previous) = &loaded {
            return Some(require_match(uia.compare(previous, &document), "identity_mismatch")
                .and_then(|_| destination.active()));
        }
        loaded = Some(document);
        None
    })
}

pub(super) fn run(url: &Url, action: Option<super::BrowserAction>, revision: Option<&str>, baseline: Option<Baseline>)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let uia = Automation::connect().map_err(|_| UIA_FAILED)?;
    if action == Some(super::BrowserAction::CheckSubmission) || baseline.is_some() {
        return registration::recheck(&uia, url, revision, baseline).or_else(|failure| failure.finish("reused"));
    }
    // Placement is a preference. Only select existing tabs in a window we activated.
    let primary = uia.primary_window().filter(|(hwnd, _)| {
        activate_window(*hwnd, Instant::now() + ACTIVATION_WAIT)
    });
    let mut route = "reused";
    let result = reuse_or_open(action, primary.as_ref(), |(hwnd, window)| {
        let retry = revision.is_some() && action == Some(super::BrowserAction::RetryAcquisition);
        let tab = uia.scan_tabs(window, url, retry)?;
        Some(Destination { hwnd: *hwnd, window: window.clone(), tab, request_pending: false })
    }, || dispatch(&uia, url, &mut route, revision.is_none()));
    result.and_then(|destination| {
        if let Some(revision) = revision {
            let target = SubmissionTarget { destination, url, document: None, editor: None };
            submit(&uia, target, revision, route)
        } else {
            confirm_open(&uia, &destination, url)?;
            Ok(BrowserActionOutcome::Completed)
        }
    }).or_else(|failure| failure.finish(route))
}

// Cancellation ends polling immediately, even when the observation crosses the deadline.
// An unavailable observation carries the diagnostic to report at the deadline.
fn wait_for_submission<T>(
    stage: &'static str, deadline: Instant,
    mut observe: impl FnMut() -> Result<T, BrowserFailure>,
) -> Result<T, BrowserFailure> {
    let mut waiting = TARGET_FAILED.at(stage, "timeout");
    match poll(deadline, || match observe() {
        Ok(ready) => Some(Ok(ready)),
        Err(failure) if failure.interrupted => Some(Err(failure)),
        Err(failure) => {
            waiting = failure;
            None
        }
    }) {
        Some(Err(stop)) => Err(stop),
        Some(Ok(ready)) if Instant::now() < deadline => Ok(ready),
        _ => {
            waiting.diagnostic.timeout = true;
            Err(waiting)
        }
    }
}

struct SubmissionTarget<'a> {
    destination: Destination,
    url: &'a Url,
    document: Option<IUIAutomationElement>,
    editor: Option<IUIAutomationElement>,
}

enum ComposerBinding<'a> {
    Preparing(&'a mut bool),
    Entered,
}

impl ComposerBinding<'_> {
    fn bind<'a, T>(&mut self, pinned: &'a mut Option<T>, observed: T,
        same: impl FnOnce(&T, &T) -> Option<bool>) -> Result<&'a T, &'static str> {
        let matches = pinned.as_ref().and_then(|previous| same(previous, &observed));
        match self {
            Self::Preparing(focus_requested) => {
                // Only called after proving the selected tab and loaded conversation.
                if matches != Some(true) { **focus_requested = false; }
                Ok(pinned.insert(observed))
            }
            Self::Entered => {
                require_match(matches, "identity_mismatch")?;
                pinned.as_ref().ok_or("incomplete")
            }
        }
    }
}

type Composer = (IUIAutomationElement, IUIAutomationElement, IUIAutomationValuePattern);

impl SubmissionTarget<'_> {
    fn snapshot(&self) -> Observation {
        Observation { document: self.document.is_some(), editor: self.editor.is_some(), ..Default::default() }
    }

    fn follow(&self, uia: &Automation, obs: &mut Observation) -> Result<(), &'static str> {
        uia.limit_probe_calls()?;
        let (address, editing, documents) = self.destination.submission_page(uia, obs)?;
        let page = submission_document(obs, &address, editing, self.url, documents.into_iter(),
            |doc| uia.in_budget().then(|| value(doc)).flatten())?;
        obs.check = "document";
        obs.retained = self.document.as_ref().and_then(|old| uia.compare(old, &page));
        Ok(())
    }

    fn composer(&mut self, uia: &Automation, evidence: &mut Evidence, mut binding: ComposerBinding<'_>)
        -> Result<Composer, BrowserFailure> {
        evidence.terminal = self.snapshot();
        let obs = &mut evidence.terminal;
        let preparing = matches!(binding, ComposerBinding::Preparing(_));
        let renderer = |why| match why {
            "missing" if preparing => DOCUMENT_NOT_READY.at("renderer", why),
            "incomplete" => DOCUMENT_NOT_READY.at("renderer", why),
            _ => BrowserFailure::interrupt("renderer", why),
        };
        let composer = |why| match why {
            "incomplete" if preparing => NOT_READY.at("composer", why),
            _ => BrowserFailure::interrupt("composer", why),
        };
        let (address, editing, documents) = self.destination.submission_page(uia, obs).map_err(renderer)?;
        if !preparing && !editing && temporary_address(&address) {
            obs.check = "address";
            obs.address = displayed_address_matches(&address, self.url);
            require_match(obs.address, "identity_mismatch").map_err(renderer)?;
        }
        let document = submission_document(obs, &address, editing, self.url, documents.into_iter(), value)
            .map_err(renderer)?;
        obs.check = "document";
        let document = binding.bind(&mut self.document, document, |a, b| {
            obs.retained = uia.compare(a, b);
            obs.retained
        }).map_err(renderer)?;
        obs.document = true;
        evidence.last = Some(*obs);
        obs.check = "composer";
        let Some((edit, pattern)) = uia.composer(document) else {
            return if preparing { Err(NOT_READY.at("composer", "unavailable")) } else { Err(composer("unavailable")) };
        };
        obs.check = "editor";
        let edit = binding.bind(&mut self.editor, edit, |a, b| uia.compare(a, b)).map_err(composer)?;
        obs.editor = true;
        self.destination.observe_active(obs).map_err(composer)?;
        obs.check = "ready";
        evidence.last = Some(*obs);
        Ok((document.clone(), edit.clone(), pattern))
    }
}

fn focused(edit: &IUIAutomationElement) -> Option<bool> {
    unsafe { Some(edit.CurrentHasKeyboardFocus().ok()?.as_bool()) }
}

fn observe_focus(edit: &IUIAutomationElement, obs: &mut Observation) -> Option<bool> {
    obs.check = "focus";
    obs.focus = focused(edit);
    obs.focus
}

fn check_focus(edit: &IUIAutomationElement, obs: &mut Observation) -> Result<(), BrowserFailure> {
    require_match(observe_focus(edit, obs), "lost").map_err(|why| BrowserFailure::interrupt("focus", why))
}

fn focus_composer(edit: &IUIAutomationElement, requested: &mut bool, obs: &mut Observation) -> Result<(), BrowserFailure> {
    obs.check = "set_focus";
    unsafe { edit.SetFocus() }.map_err(|_| FOCUS_REJECTED)?;
    *requested = true;
    match observe_focus(edit, obs) {
        Some(true) => Ok(()),
        Some(false) => Err(FOCUS_NOT_ACQUIRED),
        None => Err(FOCUS_NOT_ACQUIRED.at("focus", "incomplete")),
    }
}

fn classify_follow(result: Result<(), &'static str>, obs: &Observation) -> &'static str {
    match result {
        Err("missing") => "absent",
        Err("departed" | "identity_mismatch") => "departed",
        Ok(()) if obs.document && obs.retained == Some(true) => "same",
        Ok(()) if obs.document && obs.retained == Some(false) => "replaced",
        _ => "unknown",
    }
}

fn attach_failure(mut failure: BrowserFailure, mut evidence: Evidence,
    follow: impl FnOnce() -> (Observation, &'static str)) -> BrowserFailure {
    if (failure.interrupted || failure.diagnostic.timeout) && !failure.submission_uncertain && evidence.phase == "pre"
        && failure.diagnostic.stage == "renderer" && failure.diagnostic.condition == "missing" {
        let (observation, recovery) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(follow))
            .unwrap_or((Observation::default(), "unknown"));
        evidence.recovery = recovery;
        evidence.follow = Some(observation);
    }
    failure.diagnostic.evidence = Some(Box::new(evidence));
    failure
}

fn submit(uia: &Automation, mut target: SubmissionTarget<'_>, revision: &str, route: &'static str)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let mut evidence = Evidence { phase: "pre", ..Default::default() };
    let mut baseline = None;
    match prepare_submission(uia, &mut target, revision, &mut evidence, &mut baseline) {
        Ok(send) => {
            let before = baseline.ok_or_else(|| BrowserFailure::interrupt("registration", "missing").after_entry())?;
            evidence.terminal.check = "invoke";
            if unsafe { send.Invoke() }.is_err() {
                return Ok(uncertain(BrowserFailure::interrupt("send", "unconfirmed"), route, evidence, Some(before)));
            }
            Ok(registration::confirm(uia, &target.destination, target.url, revision, before, route, evidence))
        }
        Err(failure) if failure.submission_uncertain => Ok(uncertain(failure, route, evidence, baseline)),
        Err(failure) => Err(attach_failure(failure, evidence, || {
            // The per-command client is discarded on return. No automation follows this read.
            let mut follow = target.snapshot();
            uia.probe_until.set(Some(Instant::now() + Duration::from_millis(100)));
            let result = target.follow(uia, &mut follow);
            let recovery = if uia.in_budget() { classify_follow(result, &follow) } else { "unknown" };
            (follow, recovery)
        })),
    }
}

fn prepare_submission(uia: &Automation, target: &mut SubmissionTarget<'_>, revision: &str,
    evidence: &mut Evidence, baseline: &mut Option<Baseline>)
    -> Result<IUIAutomationInvokePattern, BrowserFailure> {
    let mut focus_requested = false;
    let deadline = Instant::now() + COMPOSER_WAIT;
    let (_, has_draft) = wait_for_submission("composer", deadline, || {
        let current = target.composer(uia, evidence, ComposerBinding::Preparing(&mut focus_requested))?;
        let edit = &current.1;
        uia.conversation_ready(edit)?;
        let has_focus = observe_focus(edit, &mut evidence.terminal)
            .ok_or_else(|| FOCUS_NOT_ACQUIRED.at("focus", "incomplete"))?;
        let (document, edit, pattern) = if has_focus {
            current
        } else {
            evidence.last = Some(evidence.terminal);
            if focus_requested { return Err(FOCUS_NOT_ACQUIRED); }
            let (_, edit, _) = target.composer(uia, evidence, ComposerBinding::Preparing(&mut focus_requested))?;
            uia.conversation_ready(&edit)?;
            evidence.terminal.check = "focus";
            if Instant::now() >= deadline { return Err(BrowserFailure::interrupt("focus", "timeout")); }
            focus_composer(&edit, &mut focus_requested, &mut evidence.terminal)?;
            evidence.last = Some(evidence.terminal);
            let refreshed = target.composer(uia, evidence, ComposerBinding::Preparing(&mut focus_requested))?;
            uia.conversation_ready(&refreshed.1)?;
            if !focus_requested { return Err(FOCUS_NOT_ACQUIRED); }
            refreshed
        };
        evidence.terminal.check = "draft";
        let draft = composer_has_content(&edit, &pattern)
            .map_err(|_| NOT_READY.at("revision_entry", "incomplete"))?;
        evidence.terminal.check = "buttons";
        let has_draft = draft || !uia.enabled_send(&document)
            .map_err(|_| NOT_READY.at("send", "incomplete"))?.is_empty();
        match observe_focus(&edit, &mut evidence.terminal) {
            Some(true) => {}
            None => return Err(FOCUS_NOT_ACQUIRED.at("focus", "incomplete")),
            Some(false) => {
                // A removed editor may report lost focus. Never refocus the same
                // editor after confirmed loss, but allow a new one to initialize.
                focus_requested = true;
                target.composer(uia, evidence, ComposerBinding::Preparing(&mut focus_requested))?;
                if focus_requested {
                    evidence.terminal.check = "focus";
                    evidence.terminal.focus = Some(false);
                    return Err(BrowserFailure::interrupt("focus", "lost"));
                }
                return Err(FOCUS_NOT_ACQUIRED);
            }
        }
        target.destination.observe_active(&mut evidence.terminal).map_err(|why| match why {
            "incomplete" => NOT_READY.at("revision_entry", why),
            _ => BrowserFailure::interrupt("revision_entry", why),
        })?;
        Ok((pattern, has_draft))
    })?;

    evidence.last = Some(evidence.terminal);
    evidence.terminal.check = if has_draft { "draft" } else { "entry" };
    if has_draft { return Err(HAS_DRAFT); }
    evidence.terminal.check = "registration";
    *baseline = Some(Baseline::capture(uia, target).ok_or(NOT_READY.at("registration", "unavailable"))?);
    let (_, edit, pattern) = target.composer(uia, evidence, ComposerBinding::Entered)?;
    check_focus(&edit, &mut evidence.terminal)?;
    let draft = composer_has_content(&edit, &pattern)?;
    evidence.terminal.check = "entry";
    enter_revision(&pattern, draft, revision)?;
    evidence.phase = "post";
    ready_send(uia, target, revision, evidence).map_err(BrowserFailure::after_entry)
}

fn enter_revision(pattern: &IUIAutomationValuePattern, has_draft: bool, revision: &str)
    -> Result<(), BrowserFailure> {
    if has_draft { return Err(HAS_DRAFT); }
    unsafe { pattern.SetValue(&BSTR::from(revision)) }.map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_INPUT", "Chrome rejected the revision input",
    ).at("revision_entry", "rejected").after_entry())
}

fn composer_has_content(edit: &IUIAutomationElement, pattern: &IUIAutomationValuePattern)
    -> Result<bool, BrowserFailure> {
    let text = unsafe { pattern.CurrentValue() }.map_err(|_| NOT_READY)?;
    let text = String::try_from(&text).map_err(|_| NOT_READY)?;
    let range = if matches!(text.as_str(), "\n" | "\r\n") {
        Some(range_text(edit).ok_or(NOT_READY)?)
    } else {
        None
    };
    Ok(!empty_composer(&text, || range))
}

fn ready_send(uia: &Automation, target: &mut SubmissionTarget<'_>, revision: &str, evidence: &mut Evidence)
    -> Result<IUIAutomationInvokePattern, BrowserFailure> {
    let mut saw_content = false;
    wait_for_submission("send", Instant::now() + SEND_WAIT, || {
        let composer = target.composer(uia, evidence, ComposerBinding::Entered)?;
        let result = uia.observe_send(&target.destination, composer, revision, &mut saw_content, &mut evidence.terminal);
        if evidence.terminal.focus == Some(true) && evidence.terminal.check != "focus" {
            if let Some(last) = &mut evidence.last { last.focus = Some(true); }
        }
        result
    })?
}

fn require_revision(pattern: &IUIAutomationValuePattern, revision: &str) -> Result<(), BrowserFailure> {
    let content = unsafe { pattern.CurrentValue() }
        .map_err(|_| BrowserFailure::interrupt("revision_entry", "incomplete"))?;
    if content == revision { Ok(()) } else { Err(BrowserFailure::interrupt("revision_entry", "changed")) }
}

fn uncertain(failure: BrowserFailure, route: &'static str, evidence: Evidence, baseline: Option<Baseline>)
    -> BrowserActionOutcome {
    let mut diagnostic = failure.with_route(route).diagnostic;
    diagnostic.evidence = Some(Box::new(evidence));
    BrowserActionOutcome::Interrupted { reason: super::Interruption::CheckConversation, diagnostic, baseline }
}

#[cfg(test)]
mod tests {
    use super::{
        composer_action_ready, displayed_address_matches, empty_composer, renderer_matches,
        selected_address_matches, submission_document, wait_for_submission, web_url, Duration, Instant,
        BSTR, CONVERSATION_NOT_READY, DOCUMENT_NOT_READY, RESPONSE_GENERATING, SEND_NOT_READY,
    };

    #[test]
    fn native_automation_accepts_observation_timeouts() {
        let uia = super::Automation::connect().expect("Windows UI Automation");
        uia.limit_probe_calls().expect("pre-entry diagnostic probe timeouts");
    }

    #[test]
    #[ignore = "requires an owned foreground Chrome window with a one-use loopback editor"]
    fn exercise_native_composer() {
        use super::*;
        let nonce = std::env::var("HUB_LOOPBACK_NONCE").unwrap();
        assert!(nonce.len() == 32 && nonce.bytes().all(|c| c.is_ascii_hexdigit()));
        let port: u16 = std::env::var("HUB_LOOPBACK_PORT").unwrap().parse().unwrap();
        let url = web_url(&format!("http://127.0.0.1:{port}/{nonce}")).unwrap();
        let panel = match std::env::var("HUB_LOOPBACK_PANEL").unwrap().as_str() {
            "open" => true, "closed" => false, _ => panic!("expected panel state"),
        };
        let uia = Automation::connect().unwrap();
        let deadline = Instant::now() + DISCOVERY_WAIT;
        let destination = wait_for_submission("destination", deadline, || {
            let hwnd = unsafe { GetForegroundWindow() };
            let target = uia.selected_destination(hwnd, &url, false, &mut super::Observation::default())
                .map_err(|why| TARGET_FAILED.at("destination", why))?;
            (!target.request_pending).then_some(target).ok_or(DOCUMENT_NOT_READY)
        }).expect("owned foreground fixture");
        let window = &destination.window;
        let documents = || {
            destination.verify(&uia).unwrap();
            let docs = uia.visible_documents(window).unwrap();
            let open = docs.iter().any(|d| value(d).as_deref() == Some("chrome://read-later.top-chrome/"));
            let page = unique(docs.iter().filter(|d| value(d).as_deref() == Some(url.as_str()))).unwrap();
            assert_eq!(docs.len(), 1 + usize::from(open));
            (page.clone(), open)
        };
        let (page, _) = documents();
        wait(deadline, || (documents().1 == panel).then_some(())).expect("panel state");
        let case = std::env::var("HUB_LOOPBACK_CASE").unwrap_or_default();
        assert!(matches!(case.as_str(), "" | "draft" | "reuse" | "departure" | "reject" | "ambiguous"
            | "disabled" | "switch" | "replace"));
        if case == "reuse" {
            let tab = reuse_or_open(None, Some(window), |w| uia.scan_tabs(w, &url, false),
                || panic!("fixture must not launch Chrome")).unwrap();
            assert_eq!(uia.compare(&destination.tab.element, &tab.element), Some(true));
        }
        let (edit, pattern) = uia.composer(&page).unwrap();
        if case == "reject" {
            // The fixture can prove refusal by the actual submission path.
            // It must never qualify as a conversation, even with a writable editor.
            let initial = value(&edit).unwrap();
            let target = SubmissionTarget {
                destination, url: &url, document: Some(page), editor: Some(edit.clone()),
            };
            let failure = submit(&uia, target, REVISION, "reused").unwrap_err();
            assert!(failure.interrupted && !failure.submission_uncertain);
            assert_eq!(failure.diagnostic.stage, "renderer");
            assert_eq!(failure.diagnostic.condition, "identity_mismatch");
            assert_eq!(value(&edit).as_deref(), Some(initial.as_str()));
            return;
        }
        let verify = || {
            let (address, editing, docs) = destination.submission_page(&uia, &mut Observation::default()).unwrap();
            assert!(!destination_evidence(&address, editing, &url, docs.iter().map(value), false).unwrap());
            assert_eq!(docs.len(), 1 + usize::from(panel));
            let current = unique(docs.iter().filter(|d| value(d).as_deref() == Some(url.as_str()))).unwrap();
            assert_eq!(uia.compare(&page, current), Some(true));
            let (editor, writable) = uia.composer(current).unwrap();
            assert_eq!(uia.compare(&edit, &editor), Some(true));
            assert_eq!(unsafe { edit.CurrentAutomationId().unwrap() }, "prompt-textarea");
            assert_eq!(unsafe { edit.CurrentName().unwrap() }, nonce.as_str());
            uia.conversation_ready(&edit).unwrap();
            destination.active().unwrap();
            (current.clone(), editor, writable)
        };
        if case == "departure" {
            verify();
            wait(deadline, || matches!(uia.selected_destination(destination.hwnd, &url, false, &mut super::Observation::default()),
                Err("navigation_mismatch")).then_some(())).expect("fixture navigated away");
            destination.verify(&uia).unwrap();
            assert!(uia.address_matches(window, &url) == Some(false));
            return;
        }
        let mut requested = false;
        let focus_deadline = Instant::now() + COMPOSER_WAIT;
        let draft = wait_for_submission("composer", focus_deadline, || {
            verify();
            let has_focus = focused(&edit).unwrap();
            eprintln!("panel={panel} keyboard focus={has_focus} requested={requested}");
            if !has_focus {
                if requested { return Err(FOCUS_NOT_ACQUIRED); }
                verify();
                focus_composer(&edit, &mut requested, &mut Observation::default())?;
            }
            verify();
            let draft = composer_has_content(&edit, &pattern)? || !uia.enabled_send(&page)?.is_empty();
            check_focus(&edit, &mut Observation::default())?;
            destination.active().unwrap();
            Ok(draft)
        }).unwrap();
        eprintln!("SetFocus={requested} keyboard focus=true draft={draft}");
        destination.active().unwrap();
        const REVISION: &str = "revision-772-0123456789abcdef";
        if case == "draft" {
            assert!(draft);
            let error = enter_revision(&pattern, draft, REVISION).unwrap_err();
            assert_eq!(error.code, "WORK_POPUP_BROWSER_DRAFT");
            assert!(!error.submission_uncertain);
            verify();
            assert_eq!(value(&edit).as_deref(), Some("existing draft"));
            return;
        }
        enter_revision(&pattern, draft, REVISION).unwrap();
        if case == "switch" {
            wait(deadline, || (selected(&destination.tab.selection) == Some(false)).then_some(()))
                .expect("fixture switched tabs");
            let mut target = SubmissionTarget { destination, url: &url, document: Some(page), editor: Some(edit) };
            let failure = ready_send(&uia, &mut target, REVISION, &mut Evidence::default()).map_err(BrowserFailure::after_entry).unwrap_err();
            assert!(failure.interrupted && failure.submission_uncertain);
            assert_eq!(failure.diagnostic.condition, "departed");
            return;
        }
        if case == "replace" {
            let replacement = wait(deadline, || {
                let current = uia.composer(&page)?.0;
                (uia.compare(&edit, &current) == Some(false)).then_some(current)
            }).expect("replacement editor");
            let mut pinned = Some(edit.clone());
            assert_eq!(ComposerBinding::Entered.bind(&mut pinned, replacement, |a, b| uia.compare(a, b)).err(),
                Some("identity_mismatch"));
            assert!(check_focus(&edit, &mut Observation::default()).unwrap_err().interrupted);
            return;
        }
        let mut seen = false;
        let mut observe = || uia.observe_send(&destination, verify(), REVISION, &mut seen, &mut Observation::default());
        if case == "disabled" {
            assert_eq!(observe().unwrap_err().diagnostic.condition, "not_ready");
            assert!(seen);
            return;
        }
        let result = wait_for_submission("send", Instant::now() + SEND_WAIT, observe).unwrap();
        if case == "ambiguous" {
            assert_eq!(result.unwrap_err().diagnostic.condition, "ambiguous");
            return;
        }
        let send = result.unwrap();
        assert!(composer_has_content(&edit, &pattern).unwrap());
        assert_eq!(value(&edit).as_deref(), Some(REVISION));
        check_focus(&edit, &mut Observation::default()).unwrap();
        destination.active().unwrap();
        unsafe { send.Invoke() }.unwrap();
        eprintln!("exact value and Invoke complete panel={panel}");
    }

    #[test]
    #[ignore = "read-only observation of a controlled Chrome loopback composer"]
    fn observe_native_composer() {
        let mut url = web_url(&std::env::var("HUB_LOOPBACK_URL").unwrap()).unwrap();
        assert_eq!(url.host_str(), Some("127.0.0.1"));
        let uia = super::Automation::connect().unwrap();
        let destination = if std::env::var_os("HUB_LOOPBACK_FOREGROUND").is_some() {
            let start = Instant::now();
            let destination = super::wait(start + super::DISCOVERY_WAIT, || {
                let hwnd = unsafe { super::GetForegroundWindow() };
                let observed = uia.selected_destination(hwnd, &url, true, &mut super::Observation::default());
                match &observed {
                    Ok(target) => eprintln!("selected pending={}", target.request_pending),
                    Err(reason) => {
                        let window = super::chrome_pid(hwnd).ok().flatten()
                            .and_then(|pid| uia.chrome_window(hwnd, pid));
                        if let Some(window) = window {
                            let requested = uia.omnibox(&window)
                                .is_some_and(|(bar, editing)| !editing && super::bar_agrees(&bar, &url));
                            let docs = uia.visible_documents(&window);
                            let empty = docs.as_ref().is_some_and(Vec::is_empty);
                            let blank = docs.iter().flatten().any(|doc|
                                super::value(doc).as_deref() == Some("about:blank"));
                            eprintln!("requested={requested}, empty={empty}, blank={blank}");
                        }
                        eprintln!("selection waiting: {reason}");
                    }
                }
                let destination = observed.ok()?;
                destination.verify(&uia).ok()?;
                Some(destination)
            }).expect("selected foreground fixture");
            eprintln!("acquired at {:?}, pending={}", start.elapsed(), destination.request_pending);
            if destination.request_pending {
                let docs = uia.visible_documents(&destination.window).unwrap();
                eprintln!("empty={}, blank={}", docs.is_empty(), docs.iter().any(|doc|
                    super::value(doc).as_deref() == Some("about:blank")));
            }
            super::confirm_open(&uia, &destination, &url).expect("foreground navigation");
            eprintln!("confirmed at {:?}", start.elapsed());
            if std::env::var_os("HUB_LOOPBACK_REDIRECT").is_some() {
                assert!(destination.request_pending);
                url.set_path("/final");
            }
            destination
        } else {
            super::unique(super::chrome_handles().unwrap().into_iter()
                .filter_map(|(hwnd, _)| uia.selected_destination(hwnd, &url, false, &mut super::Observation::default()).ok()))
                .expect("one selected fixture destination")
        };
        let window = destination.window.clone();
        let tab = uia.selected_tab(&window).expect("one selected native tab");
        assert_eq!(uia.compare(&destination.tab.element, &tab.element), Some(true));
        assert_eq!(super::selected(&tab.selection), Some(true));
        let deadline = Instant::now() + super::DISCOVERY_WAIT;
        let page = super::wait(deadline, || {
            assert_eq!(super::selected(&tab.selection), Some(true));
            super::unique(uia.visible_documents(&window)?.into_iter().filter(|d|
                super::value(d).as_deref() == Some(url.as_str())))
        }).expect("unique renderer URL");
        assert_eq!(unsafe { page.CurrentAutomationId().unwrap() }, "RootWebArea");
        let buttons = uia.enabled_send(&page).unwrap();
        let editor = uia.composer(&page);
        match std::env::var("HUB_LOOPBACK_CASE").as_deref() {
            Ok("unavailable") => assert!(editor.is_none()),
            Ok("replacement_draft") => {
                let mut pinned = Some(editor.expect("initial editor").0);
                let deadline = Instant::now() + super::COMPOSER_WAIT;
                let current = || {
                    assert_eq!(super::selected(&tab.selection), Some(true));
                    let docs = uia.visible_documents(&window).unwrap();
                    let doc = super::unique(docs.iter().filter(|d|
                        super::value(d).as_deref() == Some(url.as_str()))).unwrap();
                    assert_eq!(uia.compare(&page, doc), Some(true));
                    uia.composer(doc)
                };
                eprintln!("waiting for editor removal");
                super::wait(deadline, || current().is_none().then_some(())).expect("editor gap");
                let (replacement, pattern) = super::wait(deadline, current).expect("new editor");
                assert_ne!(uia.compare(pinned.as_ref().unwrap(), &replacement), Some(true));
                let mut requested = true;
                let mut binding = super::ComposerBinding::Preparing(&mut requested);
                let edit = binding.bind(&mut pinned, replacement, |a, b| uia.compare(a, b)).unwrap();
                assert!(!requested);
                uia.conversation_ready(edit).unwrap();
                assert!(super::composer_has_content(edit, &pattern).unwrap());
            }
            Ok("generating") => {
                let (edit, _) = editor.expect("generating composer");
                let failure = uia.conversation_ready(&edit).unwrap_err();
                assert_eq!(failure.diagnostic.condition, "generating");
            }
            Ok("draft") => {
                let (edit, pattern) = editor.expect("existing draft");
                assert!(super::composer_has_content(&edit, &pattern).unwrap());
            }
            Ok("ambiguous") => assert_eq!(buttons.len(), 2),
            Ok("enabled") => assert_eq!(buttons.len(), 1),
            Ok(_) => panic!("unknown loopback case"),
            Err(_) => {
                let (edit, _) = editor.or_else(|| super::wait(deadline, || {
                    assert_eq!(super::selected(&tab.selection), Some(true));
                    uia.composer(&page)
                })).expect("writable composer");
                assert_eq!(unsafe { edit.CurrentAutomationId().unwrap() }, "prompt-textarea");
                uia.conversation_ready(&edit).expect("ready fixture composer");
                assert!(uia.enabled_send(&page).unwrap().is_empty());
            }
        }
        assert_eq!(uia.address_matches(&window, &url), Some(true));
        if std::env::var_os("HUB_LOOPBACK_FOREGROUND").is_some() {
            destination.verify(&uia).expect("same selected foreground tab after readiness");
        }
        let mut wrong = url.clone();
        wrong.set_path("/different-destination");
        assert!(matches!(uia.selected_destination(destination.hwnd, &wrong, false, &mut super::Observation::default()), Err("navigation_mismatch")));
    }

    #[test]
    fn dispatch_waits_for_the_selected_destination_without_a_tab_history() {
        let url = web_url("https://chatgpt.com/c/target").unwrap();
        let other = "https://chatgpt.com/c/other";
        let check = |address, editing, docs: &[Option<&str>]| {
            super::destination_evidence(address, editing, &url, docs.iter().map(|v| v.map(str::to_owned)), false)
        };
        let page = Some(url.as_str());
        assert_eq!(check(other, false, &[page]), Err("navigation_mismatch"));
        assert_eq!(check(url.as_str(), false, &[Some(other)]), Err("navigation_mismatch"));
        assert_eq!(check(url.as_str(), false, &[page, page]), Err("ambiguous"));
        assert_eq!(check(url.as_str(), true, &[page]), Err("editing"));
        assert_eq!(check(url.as_str(), false, &[]), Ok(true));
        assert_eq!(check(url.as_str(), false, &[Some("about:blank")]), Err("incomplete"));
        let mut observations = [
            check(other, false, &[Some(other)]),
            check("about:blank", false, &[]),
            check("chatgpt.com", false, &[None]),
            check("chatgpt.com", false, &[Some("chrome://find/"), page]),
        ].into_iter();
        super::wait_for_submission("destination", Instant::now() + super::DISCOVERY_WAIT, || {
            observations.next().unwrap().map_err(|why| super::TARGET_FAILED.at("destination", why))
        }).unwrap();
        assert!(observations.next().is_none());
    }

    #[test]
    fn empty_host_with_reading_list_can_pin_only_the_request() {
        let target = web_url("https://chatgpt.com/c/target").unwrap();
        let panel = Some("chrome://read-later.top-chrome/");
        let pending = |docs: &[Option<&str>], host| super::only_ancillary_siblings(docs, host, |v| v.map(str::to_owned));
        assert!(pending(&[None, panel], 0));
        assert!(pending(&[panel, None], 1));
        for sibling in [None, Some(""), Some("chrome://other/"), Some(target.as_str())] {
            assert!(!pending(&[None, panel, sibling], 0));
        }
        assert_eq!(super::destination_evidence(target.as_str(), false, &target, std::iter::empty(), false), Ok(true));
        assert_eq!(super::destination_evidence("chatgpt.com", false, &target, std::iter::empty(), false), Err("incomplete"));
    }

    #[test]
    fn reading_list_does_not_replace_or_conflict_with_the_selected_page() {
        let target = web_url("https://chatgpt.com/g/g-p-example/c/target").unwrap();
        let page = target.as_str();
        let panel = "chrome://read-later.top-chrome/";
        let check = |docs: &[&str]| {
            let acquisition = super::destination_evidence(page, false, &target,
                docs.iter().map(|raw| Some(raw.to_string())), false);
            let submission = submission_document(&mut super::Observation::default(), "chatgpt.com", false, &target,
                docs.iter().copied(), |raw| Some(raw.to_string())).map(|doc| doc == page);
            let discovery = renderer_matches(docs.iter().map(|raw| Some(raw.to_string())), &target);
            (acquisition, submission, discovery)
        };
        for docs in [[page, panel], [panel, page]] {
            assert_eq!(check(&docs), (Ok(false), Ok(true), Some(true)));
        }
        assert_eq!(check(&[panel]), (Ok(true), Err("missing"), None));
        assert_eq!(super::destination_evidence("chatgpt.com", false, &target,
            [Some(panel.to_owned())].into_iter(), false), Err("incomplete"));
        for docs in [vec![panel, page, page], vec![page, panel, "https://chatgpt.com/c/other"],
            vec![panel, "https://chatgpt.com/g/g-p-other/c/target", page], vec![page, "chrome://reading-list/"],
            vec![page, "chrome://read-later.top-chrome/?other"], vec![page, panel, ""]] {
            let (acquisition, submission, discovery) = check(&docs);
            assert!(acquisition.is_err() && submission.is_err() && discovery != Some(true), "{docs:?}");
        }
    }

    #[test]
    fn retry_skips_an_address_only_match_before_one_dispatch() {
        let target = web_url("https://chatgpt.com/c/target").unwrap();
        let retry = Some(crate::work_completion_url::BrowserAction::RetryAcquisition);
        let acquire = |tabs: Vec<Vec<&str>>| {
            super::reuse_or_open(retry, Some(tabs), |tabs| {
                super::find_match(tabs, Instant::now() + super::DISCOVERY_WAIT, |docs| {
                    super::retry_match(target.as_str(), false, &target, || Some(docs.clone()), |v| Some(v.to_string()))
                }).map(|_| "reused")
            }, || Ok("dispatched")).unwrap()
        };
        let panel = "chrome://read-later.top-chrome/";
        let page = target.as_str();
        assert_eq!(acquire(vec![vec![], vec![panel], vec!["about:blank"], vec![page, page],
            vec!["https://chatgpt.com/c/other"]]), "dispatched");
        assert_eq!(acquire(vec![vec![panel], vec![panel, page]]), "reused");
    }

    #[test]
    fn unresolved_and_blank_tabs_do_not_hide_a_later_match() {
        let target = web_url("https://chatgpt.com/c/target").unwrap();
        let tabs = vec!["", "chatgpt.com", "https://example.org", target.as_str(), "unvisited"];
        let result = super::reuse_or_open(None, Some(()), |_| {
            super::find_match(tabs, Instant::now() + super::DISCOVERY_WAIT, |address| {
                assert_ne!(*address, "unvisited");
                selected_address_matches(address, address.is_empty(), &target, || {
                    let pages = ["chrome://new-tab-page/", "chrome://reading-list/"];
                    renderer_matches(pages.iter().map(|page| Some(page.to_string())), &target)
                })
            })
        }, || panic!("unexpected new tab"));
        assert_eq!(result.ok(), Some(target.as_str()));
    }

    #[test]
    fn absent_inaccessible_and_expired_scans_each_open_once() {
        let later = Instant::now() + super::DISCOVERY_WAIT;
        for (tabs, deadline) in [
            (vec![Some(false)], later),
            (vec![None, Some(false)], later),
            (vec![], later),
            (vec![Some(true)], Instant::now()),
        ] {
            let mut opens = 0;
            let result = super::reuse_or_open(None, Some(tabs),
                |tabs| super::find_match(tabs, deadline, |tab| *tab).map(Some),
                || { opens += 1; Ok(None) });
            assert!(matches!(result, Ok(None)));
            assert_eq!(opens, 1);
        }
    }

    #[test]
    fn unavailable_placement_launches_but_lost_reuse_never_reopens() {
        for action in [None, Some(super::super::BrowserAction::OpenNewTab)] {
            let launched = super::reuse_or_open(action, None::<()>, |_| panic!("inactive scan"),
                || Ok("launched"));
            assert_eq!(launched.ok(), Some("launched"));
        }
        let lost = super::reuse_or_open(None, Some(()), |_| Some(None::<()>),
            || panic!("lost the selected match"));
        assert!(matches!(lost, Ok(None)));
    }

    #[test]
    fn direct_open_skips_discovery_and_navigation_errors_propagate() {
        let action = super::super::BrowserAction::OpenNewTab;
        assert!(matches!(super::reuse_or_open(Some(action), Some(()), |_| panic!(), || Ok(())), Ok(())));
        let error = super::reuse_or_open(None, Some(()), |_| None::<()>,
            || Err(super::BrowserFailure::new("WORK_POPUP_BROWSER_LAUNCH", "failed"))).unwrap_err();
        assert_eq!(error.code, "WORK_POPUP_BROWSER_LAUNCH");
    }

    #[test]
    fn composer_actions_distinguish_idle_generation_and_a_loading_shell() {
        for name in ["Start Voice", "음성 대화 시작", "보내기"] {
            assert!(matches!(composer_action_ready(&BSTR::from(name), || true), Ok(true)));
            assert!(matches!(composer_action_ready(&BSTR::from(name), || false), Ok(false)));
        }
        assert!(matches!(composer_action_ready(&BSTR::from("Dictate"), || true), Ok(false)));
        assert!(matches!(composer_action_ready(&BSTR::from("중지"), || true), Err(_)));
    }

    #[test]
    fn readiness_continues_after_unavailable_observations_and_stops_on_departure() {
        let mut observations = [Err(DOCUMENT_NOT_READY), Err(CONVERSATION_NOT_READY),
            Err(RESPONSE_GENERATING), Err(SEND_NOT_READY), Err::<(), _>(super::BrowserFailure::interrupt("focus", "lost"))]
            .into_iter();
        let result = wait_for_submission("send", Instant::now() + super::SEND_WAIT, || {
            observations.next().expect("cancellation must end polling")
        });
        let stop = result.unwrap_err();
        assert!(stop.interrupted);
        assert_eq!((stop.diagnostic.stage, stop.diagnostic.condition), ("focus", "lost"));
        assert!(observations.next().is_none());
    }

    #[test]
    fn renderer_evidence_separates_absence_conflict_and_unreadable_values() {
        let target = web_url("https://chatgpt.com/c/private-id").unwrap();
        let check = |address: &str, docs: Vec<Option<&str>>, host| {
            let mut obs = super::Observation { raw: Some(if host { 1 } else { docs.len() }),
                check: if host { "empty_host" } else { "documents" }, ..Default::default() };
            let result = submission_document(&mut obs, address, false, &target,
                docs.into_iter(), |raw| raw.map(str::to_owned));
            assert!(!serde_json::to_string(&obs).unwrap().contains("private"));
            (result.unwrap_err(), obs)
        };
        for (docs, host, expected) in [(vec![], false, "empty_set"), (vec![], true, "empty_host"),
            (vec![Some("chrome://read-later.top-chrome/")], false, "ancillary_only")] {
            let (why, obs) = check(target.as_str(), docs, host);
            assert_eq!((why, obs.check, obs.eligible), ("missing", expected, Some(0)));
        }
        let other = "https://chatgpt.com/c/private-other";
        let (why, obs) = check(other, vec![], false);
        assert_eq!((why, obs.check, obs.address), ("identity_mismatch", "address", Some(false)));
        let (why, obs) = check(target.as_str(), vec![Some(other)], false);
        assert_eq!((why, obs.check, obs.page), ("identity_mismatch", "page", Some(false)));
        let (why, obs) = check("", vec![Some(other)], false);
        assert_eq!((why, obs.page), ("identity_mismatch", Some(false)));
        let (why, obs) = check("", vec![Some(target.as_str())], false);
        assert_eq!((why, obs.check), ("incomplete", "address"));
        let (why, obs) = check(target.as_str(), vec![None], false);
        assert_eq!((why, obs.page, obs.eligible), ("incomplete", None, None));
    }

    #[test]
    fn follow_is_diagnostic_only_and_needs_positive_identity() {
        use super::{attach_failure, classify_follow, BrowserFailure, Evidence, Observation};
        let pre = || Evidence { phase: "pre", ..Default::default() };
        for (document, retained, expected) in [(true, Some(true), "same"), (true, Some(false), "replaced"),
            (true, None, "unknown"), (false, Some(true), "unknown")] {
            let obs = Observation { document, retained, ..Default::default() };
            let failure = attach_failure(BrowserFailure::interrupt("renderer", "missing"), pre(),
                || (obs, classify_follow(Ok(()), &obs)));
            let receipt = serde_json::to_value(failure.finish("reused").unwrap()).unwrap();
            assert_eq!(receipt["outcome"], "interrupted");
            assert_eq!(receipt["reason"], "departed");
            assert_eq!(receipt["diagnostic"]["condition"], "missing");
            assert_eq!(receipt["diagnostic"]["evidence"]["recovery"], expected);
        }
        for (why, expected) in [("identity_mismatch", "departed"), ("departed", "departed"),
            ("missing", "absent"), ("incomplete", "unknown"), ("ambiguous", "unknown")] {
            assert_eq!(classify_follow(Err(why), &Observation::default()), expected);
        }
        let missed = attach_failure(BrowserFailure::interrupt("renderer", "missing"), pre(), || panic!("probe"));
        assert_eq!(missed.diagnostic.evidence.unwrap().recovery, "unknown");
        let mut missing = DOCUMENT_NOT_READY.at("renderer", "missing");
        missing.diagnostic.timeout = true;
        let timeout = attach_failure(missing, pre(), || (Observation::default(), "absent"));
        let failure = timeout.finish("reused").unwrap_err();
        assert!(failure.diagnostic.timeout && !failure.submission_uncertain);
        assert_eq!(failure.diagnostic.evidence.unwrap().recovery, "absent");
        for failure in [BrowserFailure::interrupt("renderer", "missing").after_entry(),
            BrowserFailure::interrupt("renderer", "identity_mismatch"), DOCUMENT_NOT_READY] {
            let result = attach_failure(failure, pre(), || (Observation::default(), "same"));
            assert!(result.diagnostic.evidence.unwrap().follow.is_none());
        }
    }

    #[test]
    fn confirmation_reports_only_the_terminal_observation() {
        for (stage, condition) in [("renderer", "ambiguous"), ("navigation", "departed")] {
            let failure = super::wait_for_confirmation::<()>(stage, Instant::now() + Duration::from_secs(1),
                || Some(Err(condition))).unwrap_err();
            let outcome = failure.finish("dispatched").unwrap();
            let receipt = serde_json::to_value(outcome).unwrap();
            assert_eq!(receipt["reason"], "departed");
            assert_eq!(receipt["diagnostic"], serde_json::json!({
                "build": super::super::BUILD, "stage": stage, "condition": condition, "route": "dispatched", "timeout": false,
            }));
        }
        let timeout = super::wait_for_confirmation::<()>("navigation", Instant::now(),
            || panic!("expired")).unwrap_err();
        assert!(timeout.diagnostic.timeout);
        assert_eq!(timeout.diagnostic.condition, "timeout");
    }

    #[test]
    fn uncertain_invocation_cannot_complete_a_revision() {
        use super::*;
        let outcome = uncertain(BrowserFailure::interrupt("send", "unconfirmed"), "dispatched",
            Evidence { phase: "post", ..Default::default() }, None);
        let receipt = serde_json::to_value(outcome).unwrap();
        assert_eq!(receipt["outcome"], "interrupted");
        assert_eq!(receipt["reason"], "check_conversation");
        assert_eq!(receipt["diagnostic"]["condition"], "unconfirmed");
    }

    #[test]
    fn send_budget_allows_late_readiness_and_returns_immediately_when_ready() {
        assert_eq!(super::SEND_WAIT, Duration::from_secs(35));
        for delay in [0, 26] {
            let start = Instant::now();
            let mut observations = 0;
            wait_for_submission("send", start + super::SEND_WAIT, || {
                observations += 1;
                match start.elapsed().as_secs() {
                    elapsed if elapsed >= delay => Ok(()),
                    0..=1 => Err(super::INPUT_NOT_OBSERVED),
                    _ => Err(SEND_NOT_READY),
                }
            }).unwrap();
            if delay == 0 { assert_eq!(observations, 1); }
        }
    }

    #[test]
    fn input_and_send_share_one_timeout_after_entry() {
        let start = Instant::now();
        let failure = wait_for_submission::<()>("send", start + super::SEND_WAIT, || {
            if start.elapsed().as_secs() < 2 { Err(super::INPUT_NOT_OBSERVED) } else { Err(SEND_NOT_READY) }
        }).unwrap_err().after_entry();
        assert!(start.elapsed() >= super::SEND_WAIT);
        assert!(failure.diagnostic.timeout && failure.submission_uncertain);
        assert_eq!(failure.diagnostic.stage, "send");
    }

    #[test]
    fn terminal_readiness_diagnostics_preserve_the_observed_boundary() {
        for (failure, stage, condition) in [
            (super::TARGET_FAILED.at("destination", "incomplete"), "destination", "incomplete"),
            (DOCUMENT_NOT_READY, "renderer", "not_ready"),
            (CONVERSATION_NOT_READY, "composer", "action_unavailable"),
            (super::FOCUS_REJECTED, "focus", "rejected"),
            (super::INPUT_NOT_OBSERVED, "revision_entry", "not_observed"),
            (SEND_NOT_READY, "send", "not_ready"),
        ] {
            let mut observation = Some(failure);
            let result = wait_for_submission::<()>(stage, Instant::now() + Duration::from_millis(40),
                || Err(observation.take().unwrap()));
            let failure = result.unwrap_err().finish("dispatched").unwrap_err();
            assert_eq!((failure.diagnostic.stage, failure.diagnostic.condition), (stage, condition));
            assert!(failure.diagnostic.timeout);
            assert_eq!(failure.diagnostic.route, "dispatched");
        }
    }

    #[test]
    fn empty_composer_accepts_one_placeholder_line_break() {
        assert!(empty_composer("", || panic!("Empty Value needs no fallback")));
        assert!(empty_composer("\n", || Some("\n".into())));
        assert!(empty_composer("\r\n", || Some("".into())));
        assert!(!empty_composer("\n", || None));
        assert!(!empty_composer("\n", || Some("draft\n".into())));
        assert!(!empty_composer("\n", || Some("\n\n".into())));
        for value in ["draft", " ", "\n\n", "\u{200b}"] {
            assert!(!empty_composer(value, || Some("".into())));
        }
    }

    #[test]
    fn only_an_affirmative_loaded_conversation_authorizes_submission() {
        let target = web_url("https://chatgpt.com/g/g-p-example/c/target").unwrap();
        let renderer = "https://chatgpt.com/g/g-p-example/c/target/";
        let other = "https://chatgpt.com/g/g-p-other/c/target";
        let select = |address, editing, docs: Vec<&'static str>| {
            submission_document(&mut super::Observation::default(), address, editing, &target, docs.into_iter(), |v| Some(v.to_string())).ok()
        };
        assert_eq!(select(target.as_str(), false, vec![renderer]), Some(renderer));
        assert_eq!(select("chatgpt.com", false, vec![renderer]), Some(renderer));
        assert_eq!(select(other, false, vec![renderer]), None);
        assert_eq!(select(target.as_str(), true, vec![renderer]), None);
        for docs in [vec![], vec![""], vec![renderer, ""], vec!["about:blank", ""], vec![other], vec![other, renderer],
            vec![renderer, renderer], vec!["http://chatgpt.com/g/g-p-example/c/target"]] {
            assert_eq!(select(target.as_str(), false, docs), None);
        }
    }

    #[test]
    fn selected_address_uses_unique_renderer_evidence_without_overriding_the_omnibox() {
        let target = web_url("https://chatgpt.com/c/target").unwrap();
        let renderer = "https://chatgpt.com/c/target/";
        let other = "https://chatgpt.com/c/other";
        let ancillary = "chrome://find/";
        let check = |address, editing, documents: &[&str]| {
            selected_address_matches(address, editing, &target, || {
                renderer_matches(documents.iter().map(|value| Some(value.to_string())), &target)
            })
        };

        assert_eq!(check("chatgpt.com", false, &[ancillary, renderer]), Some(true));
        assert_eq!(check("chatgpt.com/c/target", true, &[renderer, ancillary]), Some(true));
        assert_eq!(check("chatgpt.com/c/other", false, &[ancillary, renderer]), Some(false));
        assert_eq!(check("chatgpt.com/c/other", true, &[ancillary, renderer]), None);
        assert_eq!(check("chatgpt.com/c/target", true, &[other]), None);
        assert_eq!(check("chatgpt.com", false, &[other]), Some(false));
        for unavailable in [&[][..], &[""], &[renderer, renderer], &[other, ancillary]] {
            assert_eq!(check("chatgpt.com", false, unavailable), None);
        }
    }

    #[test]
    fn blank_renderer_preserves_the_request_through_redirect_confirmation() {
        let url = web_url("https://example.org/request").unwrap();
        let redirected = web_url("https://example.org/final").unwrap();
        let acquire = |address, docs: &[&str]| {
            super::destination_evidence(address, false, &url, docs.iter().map(|v| Some(v.to_string())), true)
        };
        let panel = "chrome://read-later.top-chrome/";
        assert_eq!(acquire("example.org/request", &[panel, "about:blank"]), Ok(true));
        assert_eq!(acquire("example.org/request", &["about:blank", panel]), Ok(true));
        assert_eq!(acquire("example.org/request", &[panel, url.as_str()]), Ok(false));
        let pending = acquire("example.org/request", &["about:blank"]).unwrap();
        assert!(super::navigation_matches(&url, "example.org/final", &redirected, pending));
        assert!(!super::navigation_matches(&url, "example.org/other", &redirected, pending));
        let direct = acquire(url.as_str(), &[url.as_str()]).unwrap();
        assert!(super::navigation_matches(&url, url.as_str(), &url, direct));
        assert!(!super::navigation_matches(&url, redirected.as_str(), &redirected, direct));
        assert_eq!(acquire("example.org", &["about:blank"]), Err("incomplete"));
        assert_eq!(acquire(redirected.as_str(), &[redirected.as_str()]), Err("navigation_mismatch"));
        assert_eq!(acquire(url.as_str(), &[url.as_str(), url.as_str()]), Err("ambiguous"));
        assert!(acquire(url.as_str(), &["about:blank", redirected.as_str()]).is_err());

        let stopped = super::wait_for_confirmation("navigation", Instant::now() + super::DISCOVERY_WAIT, || {
            Some(super::require_match(Some(false), "departed"))
        }).unwrap_err();
        assert_eq!(stopped.diagnostic.condition, "departed");
    }

    #[test]
    fn redirect_needs_a_request_observation_and_consistent_final_address() {
        let from = web_url("http://example.org/request").unwrap();
        let to = web_url("https://example.org/final").unwrap();
        let seen = super::bar_agrees("example.org/request", &from);
        assert!(seen);
        assert!(super::navigation_matches(&from, "example.org/request", &from, false));
        assert!(super::navigation_matches(&from, "example.org/final", &to, seen));
        assert!(!super::navigation_matches(&from, "example.org/final", &to, false));
        assert!(!super::navigation_matches(&from, "example.org/request", &to, seen));
    }

    #[test]
    fn preparing_rebinds_only_after_current_project_and_conversation_match() {
        let target = web_url("https://chatgpt.com/g/g-p-example/c/target").unwrap();
        let page = target.as_str();
        let mut requested = true;
        let mut document = Some(1);
        let mut editor = Some(2);
        let mut prepare = |pages: Vec<&str>, next_doc, next_edit| {
            submission_document(&mut super::Observation::default(), page, false, &target,
                pages.into_iter(), |raw| Some(raw.to_string()))?;
            let mut binding = super::ComposerBinding::Preparing(&mut requested);
            binding.bind(&mut document, next_doc, |a, b| Some(a == b))?;
            binding.bind(&mut editor, next_edit, |a, b| Some(a == b))?;
            Ok(requested)
        };
        assert_eq!(prepare(vec![], 3, 4), Err("missing"));
        assert_eq!(prepare(vec![page, page], 3, 4), Err("ambiguous"));
        assert_eq!(prepare(vec!["https://chatgpt.com/g/g-p-other/c/target"], 3, 4), Err("identity_mismatch"));
        assert_eq!(prepare(vec![page], 1, 2), Ok(true));
        assert_eq!(prepare(vec![page], 1, 4), Ok(false));
        assert_eq!(prepare(vec![page], 3, 5), Ok(false));
        assert_eq!((document, editor), (Some(3), Some(5)));
    }

    #[test]
    fn entered_elements_never_follow_replacement_or_unknown_identity() {
        let mut pinned = Some(1);
        let mut binding = super::ComposerBinding::Entered;
        for next in [1, 1, 2, 0] {
            let held = binding.bind(&mut pinned, next, |a, b| (*b != 0).then_some(a == b));
            assert_eq!(held.copied(), match next {
                1 => Ok(1),
                2 => Err("identity_mismatch"),
                _ => Err("incomplete"),
            });
            assert_eq!(pinned, Some(1));
        }
    }

    #[test]
    fn displayed_address_distinguishes_match_miss_and_incomplete_observation() {
        let chat = web_url("https://chatgpt.com/c/target").unwrap();
        assert_eq!(displayed_address_matches("chatgpt.com/c/target", &chat), Some(true));
        assert_eq!(displayed_address_matches("chatgpt.com/c/other", &chat), Some(false));
        assert_eq!(displayed_address_matches("chatgpt.com", &chat), None);
        assert_eq!(displayed_address_matches("chrome://newtab/", &chat), Some(false));
        let page = web_url("http://example.org/finished").unwrap();
        assert_eq!(displayed_address_matches("example.org/finished", &page), None);
        assert_eq!(displayed_address_matches("http://example.org/finished", &page), Some(true));
    }
}
