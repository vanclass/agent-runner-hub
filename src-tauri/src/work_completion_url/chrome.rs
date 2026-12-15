mod primary;
pub(crate) use primary::track_chrome_windows;

use super::{conversation, web_url, BrowserActionOutcome, BrowserFailure, Interruption};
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
    ))?;
    // A normal Chrome command line delegates to its running instance when applicable.
    Command::new(path).arg(url.as_str()).spawn().map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_LAUNCH", "Windows could not start Chrome for the configured URL",
    ))?;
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

fn activate_window(hwnd: HWND, deadline: Instant) -> Result<(), BrowserFailure> {
    (|| {
        if unsafe { IsIconic(hwnd).as_bool() } {
            if !unsafe { ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE).as_bool() } {
                return Err("ShowWindowAsync returned 0 while restoring Chrome".into());
            }
            window_activation::wait_until_restored(hwnd.0, deadline)?;
        }
        window_activation::activate(hwnd.0, deadline)
    })().map_err(|detail| ACTIVATE_FAILED.with_detail(detail))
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
);
const TARGET_FAILED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_TARGET", "Could not verify the active Chrome conversation",
);
const TAB_UNAVAILABLE: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_TAB", "Could not verify the primary Chrome window or selected tab",
);
const ACTIVATE_FAILED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_ACTIVATE", "Could not activate the matching Chrome window",
);
const DOCUMENT_NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_DOCUMENT", "Chrome did not expose the active conversation document",
);
const NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_READY", "The conversation composer did not become ready",
);
const CONVERSATION_NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_READY", "The conversation did not expose an available composer action",
);
const RESPONSE_GENERATING: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_READY", "The conversation is still generating a response",
);
const FOCUS_NOT_ACQUIRED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_FOCUS", "The conversation composer did not acquire keyboard focus",
);
const FOCUS_REJECTED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_FOCUS", "Chrome rejected the composer focus request",
);
const HAS_DRAFT: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_DRAFT", "The conversation already contains a draft",
);
const SEND_NOT_READY: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_SEND_READY", "The conversation Send button did not become available and enabled",
);
const INPUT_NOT_OBSERVED: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_SEND_READY", "Chrome did not expose composer content after revision entry",
);
const SEND_AMBIGUOUS: BrowserFailure = BrowserFailure::new(
    "WORK_POPUP_BROWSER_SEND_READY", "Chrome exposed multiple enabled Send buttons",
);

const SEND_LABELS: &[&str] = &["Send prompt", "프롬프트 보내기", "프롬프트 전송", "Send", "보내기", "전송"];
const DISCOVERY_WAIT: Duration = Duration::from_secs(15);
const SELECTION_WAIT: Duration = Duration::from_millis(1200);

fn composer_action_ready(name: &BSTR, is_enabled: impl FnOnce() -> bool) -> Result<bool, BrowserFailure> {
    if *name == "중지" {
        return Err(RESPONSE_GENERATING);
    }
    let accepts_input = *name == "Start Voice" || *name == "음성 대화 시작"
        || SEND_LABELS.iter().any(|label| *name == *label);
    Ok(accepts_input && is_enabled())
}

// One complete observation. Selection is local to a window, identity is not an index.
struct Window<T> {
    id: (HWND, u32),
    element: T,
    tabs: Vec<T>,
    selected: usize,
}

type Desktop = Vec<Window<IUIAutomationElement>>;

// Every old element must survive exactly once, in the same window. An error
// comparing two elements is neither evidence of continuity nor of a new tab.
fn addition<T>(before: &[Window<T>], now: &[Window<T>],
    same: impl Fn(&T, &T) -> Option<bool>) -> Result<Option<usize>, ()> {
    let mut added = None;
    for old in before {
        if !now.iter().any(|w| w.id == old.id) { return Err(()); }
    }
    for (index, window) in now.iter().enumerate() {
        if window.selected >= window.tabs.len() { return Err(()); }
        for old in before {
            if same(&old.element, &window.element).ok_or(())? != (old.id == window.id) {
                return Err(());
            }
        }
        let mut retained = 0;
        for (position, tab) in window.tabs.iter().enumerate() {
            let mut found = false;
            for old in before {
                for previous in &old.tabs {
                    if same(previous, tab).ok_or(())? {
                        if found || old.id != window.id { return Err(()); }
                        found = true;
                    }
                }
            }
            if found {
                retained += 1;
            } else if position != window.selected || added.replace(index).is_some() {
                return Err(());
            }
        }
        if retained != before.iter().find(|w| w.id == window.id).map_or(0, |w| w.tabs.len()) {
            return Err(());
        }
    }
    Ok(added)
}

fn chrome_handles() -> Option<Vec<(HWND, u32)>> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowThreadProcessId};

    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> windows::core::BOOL {
        let handles = &mut *(data.0 as *mut Vec<(HWND, u32)>);
        if IsWindowVisible(hwnd).as_bool() {
            let mut class = [0; 256];
            let length = GetClassNameW(hwnd, &mut class);
            if length == 0 { return false.into(); }
            if class[..length as usize].iter().copied().eq("Chrome_WidgetWin_1".encode_utf16()) {
                let mut pid = 0;
                if GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0 { return false.into(); }
                match chrome_process(pid) {
                    Some(true) => handles.push((hwnd, pid)),
                    Some(false) => (),
                    None => return false.into(),
                }
            }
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

fn reuse_or_open<T>(action: Option<super::BrowserAction>, scan: impl FnOnce() -> Option<T>,
    open: impl FnOnce() -> Result<T, BrowserFailure>) -> Result<T, BrowserFailure> {
    if action.is_none() {
        if let Some(tab) = scan() { return Ok(tab); }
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

    fn chrome_windows(&self) -> Option<Vec<(HWND, IUIAutomationElement)>> {
        let mut windows = Vec::new();
        for (hwnd, pid) in chrome_handles()? {
            let window = unsafe { self.client.ElementFromHandle(hwnd).ok()? };
            if unsafe { window.CurrentNativeWindowHandle().ok()? } != hwnd
                || unsafe { window.CurrentProcessId().ok()? } as u32 != pid {
                return None;
            }
            windows.push((hwnd, window));
        }
        Some(windows)
    }

    fn desktop(&self) -> Option<Desktop> {
        let mut desktop = Desktop::new();
        for (hwnd, window) in self.chrome_windows()? {
            let mut tabs = Vec::new();
            let mut active = None;
            for tab in self.controls_of_type(&window, UIA_TabItemControlTypeId).ok()? {
                if !self.native_branch(&tab, &window, false)? { continue; }
                let selection = unsafe { tab.GetCurrentPatternAs(UIA_SelectionItemPatternId).ok()? };
                if selected(&selection)? && active.replace(tabs.len()).is_some() { return None; }
                for previous in &tabs {
                    if self.compare(previous, &tab)? { return None; }
                }
                for other in &desktop {
                    for previous in &other.tabs {
                        if self.compare(previous, &tab)? { return None; }
                    }
                }
                tabs.push(tab);
            }
            let id = (hwnd, unsafe { window.CurrentProcessId().ok()? } as u32);
            desktop.push(Window { id, element: window, tabs, selected: active? });
        }
        chrome_handles()?.into_iter().eq(desktop.iter().map(|w| w.id)).then_some(desktop)
    }

    fn primary_window(&self) -> Result<Option<(HWND, IUIAutomationElement)>, BrowserFailure> {
        let windows = self.chrome_windows().ok_or(TAB_UNAVAILABLE)?;
        let handles: Vec<_> = windows.iter().map(|(h, _)| h.0 as usize).collect();
        let Some(chosen) = primary::select(&handles) else { return Ok(None); };
        windows.into_iter().find(|(hwnd, _)| hwnd.0 as usize == chosen)
            .map(Some).ok_or(TAB_UNAVAILABLE)
    }

    fn visible_documents(&self, window: &IUIAutomationElement) -> Option<Vec<IUIAutomationElement>> {
        let mut documents = Vec::new();
        for document in self.controls_of_type(window, UIA_DocumentControlTypeId).ok()? {
            if !unsafe { document.CurrentIsOffscreen().ok()?.as_bool() }
                && self.native_branch(&document, window, false)? {
                documents.push(document);
            }
        }
        Some(documents)
    }

    fn address_bar(&self, window: &IUIAutomationElement) -> Option<IUIAutomationElement> {
        let mut bar = None;
        for edit in self.controls_of_type(window, UIA_EditControlTypeId).ok()? {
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
            renderer_matches(self.visible_documents(window)?.into_iter(),
                |document| value(document).and_then(|v| Url::parse(&v).ok()), target)
        })
    }

    fn native_tab(&self, window: &IUIAutomationElement, element: IUIAutomationElement) -> Option<ChromeTab> {
        if !self.native_branch(&element, window, false)? { return None; }
        let selection = unsafe { element.GetCurrentPatternAs(UIA_SelectionItemPatternId).ok()? };
        Some(ChromeTab { element, selection })
    }

    fn scan_tabs(&self, window: &IUIAutomationElement, target: &Url) -> Option<ChromeTab> {
        let deadline = Instant::now() + DISCOVERY_WAIT;
        let mut candidates = Vec::new();
        for element in self.controls_of_type(window, UIA_TabItemControlTypeId).ok()? {
            if Instant::now() >= deadline { return None; }
            let Some(tab) = self.native_tab(window, element) else { continue; };
            match selected(&tab.selection) {
                Some(true) if self.address_matches(window, target) == Some(true)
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
            Some(self.address_matches(window, target)? && selected(&tab.selection)?)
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

fn submission_document<T>(address: &str, editing: bool, target: &Url,
    documents: impl Iterator<Item = T>, renderer_url: impl Fn(&T) -> Option<Url>) -> Option<T> {
    if editing || conversation(target).is_none() { return None; }
    let collapsed = matches!(address, "chatgpt.com" | "chatgpt.com/" | "https://chatgpt.com" | "https://chatgpt.com/");
    if !collapsed && displayed_address_matches(address, target) != Some(true) { return None; }
    let mut matching = None;
    for document in documents {
        let loaded = renderer_url(&document)?;
        if loaded.as_str() == "chrome://find/" { continue; }
        if !loaded.username().is_empty() || loaded.password().is_some()
            || !is_target(&loaded, target) || matching.replace(document).is_some() { return None; }
    }
    matching
}

fn renderer_matches<T>(mut documents: impl Iterator<Item = T>,
    renderer_url: impl Fn(&T) -> Option<Url>, target: &Url) -> Option<bool> {
    let first = documents.next()?;
    let Some(second) = documents.next() else {
        let loaded = renderer_url(&first)?;
        return (!temporary_address(loaded.as_str())).then(|| is_target(&loaded, target));
    };
    // Ancillary documents may coexist with one match during reuse discovery.
    unique([first, second].into_iter().chain(documents)
        .filter(|document| renderer_url(document).is_some_and(|loaded| is_target(&loaded, target))))
        .map(|_| true)
}

fn still_selected<T>(before: &[Window<T>], now: &[Window<T>], receiver: usize,
    foreground: Option<bool>, same: impl Fn(&T, &T) -> Option<bool>) -> Option<()> {
    if foreground != Some(true) || addition(before, now, &same).ok()?.is_some() { return None; }
    let pinned = &before[receiver];
    let current = now.iter().find(|w| w.id == pinned.id)?;
    same(&pinned.tabs[pinned.selected], &current.tabs[current.selected])?.then_some(())
}

struct Destination {
    desktop: Desktop,
    receiver: usize,
}

impl Destination {
    fn window(&self) -> &Window<IUIAutomationElement> {
        &self.desktop[self.receiver]
    }

    fn active(&self) -> Option<()> {
        let window = self.window();
        let selection = unsafe {
            window.tabs[window.selected].GetCurrentPatternAs(UIA_SelectionItemPatternId).ok()?
        };
        (selected(&selection)? && foreground_matches(window.id.0)?).then_some(())
    }

    fn verify(&self, uia: &Automation) -> Option<()> {
        self.active()?;
        let now = uia.desktop()?;
        still_selected(&self.desktop, &now, self.receiver, foreground_matches(self.window().id.0),
            |a, b| uia.compare(a, b))?;
        self.active()
    }
}

fn dispatch(uia: &Automation, url: &Url, primary: Option<&(HWND, IUIAutomationElement)>)
    -> Result<Option<Destination>, BrowserFailure> {
    let Some(before) = uia.desktop() else { return Ok(None); };
    if let Some((hwnd, element)) = primary {
        if !before.iter().any(|w| w.id.0 == *hwnd && uia.compare(element, &w.element) == Some(true))
            || foreground_matches(*hwnd) != Some(true) { return Ok(None); }
    } else if !before.is_empty() {
        return Ok(None);
    }
    open(url)?;
    let deadline = Instant::now() + DISCOVERY_WAIT;
    Ok(wait(deadline, || {
        let Some(desktop) = uia.desktop() else { return Some(None); };
        match addition(&before, &desktop, |a, b| uia.compare(a, b)) {
            Ok(None) => None,
            Ok(Some(receiver)) => Some(Some(Destination { desktop, receiver })),
            Err(()) => Some(None),
        }
    }).flatten())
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
fn confirm_open(uia: &Automation, destination: &Destination, url: &Url) -> bool {
    let window = &destination.window().element;
    let mut requested = false;
    let mut loaded = None;
    wait(Instant::now() + DISCOVERY_WAIT, || {
        if destination.verify(uia).is_none() { return Some(false); }
        let Some((address, false)) = uia.omnibox(window) else { return Some(false); };
        let Some(documents) = uia.visible_documents(window) else { return Some(false); };
        let mut page = None;
        for document in documents {
            let Some(raw) = value(&document) else { return Some(false); };
            if raw.starts_with("chrome://") { continue; }
            if temporary_address(&raw) && loaded.is_none() { continue; }
            let Some(url) = web_url(&raw) else { return Some(false); };
            if page.replace((document, url)).is_some() { return Some(false); }
        }
        let Some((document, page)) = page else {
            requested |= bar_agrees(&address, url);
            return if loaded.is_some() { Some(false) } else { None };
        };
        if !navigation_matches(url, &address, &page, requested) { return Some(false); }
        if let Some(previous) = &loaded {
            return Some(uia.compare(previous, &document) == Some(true)
                && destination.active().is_some());
        }
        loaded = Some(document);
        None
    }) == Some(true)
}

pub(super) fn run(url: &Url, action: Option<super::BrowserAction>, revision: Option<&str>)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let uia = Automation::connect().map_err(|_| UIA_FAILED)?;
    let primary = uia.primary_window()?;
    if let Some((hwnd, _)) = &primary {
        activate_window(*hwnd, Instant::now() + ACTIVATION_WAIT)?;
    }
    let interrupted = BrowserActionOutcome::Interrupted { reason: Interruption::Departed };
    let result = reuse_or_open(action, || {
        let (hwnd, window) = primary.as_ref()?;
        let tab = uia.scan_tabs(window, url)?;
        Some((|| {
            let desktop = uia.desktop()?;
            let receiver = desktop.iter().position(|w| w.id.0 == *hwnd)?;
            let current = &desktop[receiver];
            if !uia.compare(window, &current.element)?
                || !uia.compare(&tab.element, &current.tabs[current.selected])? { return None; }
            Some(Destination { desktop, receiver })
        })())
    }, || dispatch(&uia, url, primary.as_ref()))?;
    let Some(destination) = result else { return Ok(interrupted); };
    if let Some(revision) = revision {
        let target = SubmissionTarget { destination, url, document: None, editor: None };
        submit(&uia, target, revision)
    } else if confirm_open(&uia, &destination, url) {
        Ok(BrowserActionOutcome::Completed)
    } else {
        Ok(interrupted)
    }
}

// A successful poll carries either a ready observation or normal cancellation.
// An unavailable observation carries the diagnostic to report at the deadline.
fn wait_for_submission<T>(
    deadline: Instant,
    mut observe: impl FnMut() -> Result<Option<T>, BrowserFailure>,
) -> Result<Option<T>, BrowserFailure> {
    let mut waiting = TARGET_FAILED;
    match poll(deadline, || match observe() {
        Ok(ready) => Some(ready),
        Err(failure) => {
            waiting = failure;
            None
        }
    }) {
        Some(None) => Ok(None),
        Some(Some(ready)) if Instant::now() < deadline => Ok(Some(ready)),
        _ => Err(waiting),
    }
}

struct SubmissionTarget<'a> {
    destination: Destination,
    url: &'a Url,
    document: Option<IUIAutomationElement>,
    editor: Option<IUIAutomationElement>,
}

fn retain<T>(pinned: &mut Option<T>, observed: T, same: impl FnOnce(&T, &T) -> Option<bool>) -> Option<&T> {
    if let Some(previous) = pinned.as_ref() {
        if !same(previous, &observed)? { return None; }
    }
    Some(pinned.get_or_insert(observed))
}

type Composer = (IUIAutomationElement, IUIAutomationElement, IUIAutomationValuePattern);

impl SubmissionTarget<'_> {
    fn composer(&mut self, uia: &Automation) -> Result<Option<Composer>, BrowserFailure> {
        if self.destination.verify(uia).is_none() { return Ok(None); }
        let window = &self.destination.window().element;
        let Some((address, editing)) = uia.omnibox(window) else { return Ok(None); };
        let Some(documents) = uia.visible_documents(window) else { return Ok(None); };
        if self.document.is_none() && documents.is_empty() && !editing
            && (temporary_address(&address) || displayed_address_matches(&address, self.url) != Some(false)) {
            return Err(DOCUMENT_NOT_READY);
        }
        let Some(document) = submission_document(&address, editing, self.url, documents.into_iter(),
            |d| value(d).and_then(|v| Url::parse(&v).ok())) else { return Ok(None); };
        let Some(document) = retain(&mut self.document, document, |a, b| uia.compare(a, b))
            else { return Ok(None); };
        let Some((edit, pattern)) = uia.composer(document) else {
            return if self.editor.is_some() { Ok(None) } else { Err(NOT_READY) };
        };
        let Some(edit) = retain(&mut self.editor, edit, |a, b| uia.compare(a, b))
            else { return Ok(None); };
        if self.destination.active().is_none() { return Ok(None); }
        Ok(Some((document.clone(), edit.clone(), pattern)))
    }
}

fn focused(edit: &IUIAutomationElement) -> Option<bool> {
    unsafe { Some(edit.CurrentHasKeyboardFocus().ok()?.as_bool()) }
}

fn submit(uia: &Automation, mut target: SubmissionTarget<'_>, revision: &str)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let mut focus_requested = false;
    let deadline = Instant::now() + Duration::from_secs(30);
    let input = wait_for_submission(deadline, || {
        let Some((_, edit, _)) = target.composer(uia)? else { return Ok(None); };
        uia.conversation_ready(&edit)?;
        let Some(has_focus) = focused(&edit) else { return Ok(None); };
        if !has_focus {
            if focus_requested { return Err(FOCUS_NOT_ACQUIRED); }
            if target.composer(uia)?.is_none() || Instant::now() >= deadline { return Ok(None); }
            unsafe { edit.SetFocus() }.map_err(|_| FOCUS_REJECTED)?;
            focus_requested = true;
            match focused(&edit) {
                Some(true) => (),
                Some(false) => return Err(FOCUS_NOT_ACQUIRED),
                None => return Ok(None),
            }
        }
        let Some((document, edit, pattern)) = target.composer(uia)? else { return Ok(None); };
        uia.conversation_ready(&edit)?;
        let Ok(draft) = (unsafe { pattern.CurrentValue() }) else { return Ok(None); };
        let Ok(draft) = String::try_from(&draft) else { return Ok(None); };
        let Ok(buttons) = uia.enabled_send(&document) else { return Ok(None); };
        let has_draft = !empty_composer(&draft, || range_text(&edit)) || !buttons.is_empty();
        if focused(&edit) != Some(true) || target.destination.active().is_none() { return Ok(None); }
        Ok(Some((pattern, has_draft)))
    })?;

    let Some((pattern, has_draft)) = input else {
        return Ok(BrowserActionOutcome::Interrupted { reason: Interruption::Departed });
    };
    if has_draft { return Err(HAS_DRAFT); }
    unsafe { pattern.SetValue(&BSTR::from(revision)) }.map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_INPUT", "Chrome rejected the revision input",
    ).after_entry())?;
    invoke_send(uia, &mut target).map_err(BrowserFailure::after_entry)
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

fn invoke_send(uia: &Automation, target: &mut SubmissionTarget<'_>)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let mut saw_content = false;
    let send = wait_for_submission(Instant::now() + Duration::from_secs(25), || {
        let Some((_, edit, pattern)) = target.composer(uia)? else { return Ok(None); };
        if focused(&edit) != Some(true) { return Ok(None); }
        let Ok(content) = composer_has_content(&edit, &pattern) else { return Ok(None); };
        if !content {
            return if saw_content { Ok(None) } else { Err(INPUT_NOT_OBSERVED) };
        }
        saw_content = true;
        let Some((document, edit, pattern)) = target.composer(uia)? else { return Ok(None); };
        let Ok(buttons) = uia.enabled_send(&document) else { return Ok(None); };
        let button = match buttons.as_slice() {
            [] => return Err(SEND_NOT_READY),
            [button] => button,
            _ => return Ok(Some(Err(SEND_AMBIGUOUS))),
        };
        let invoke = unsafe { button.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) }
            .map_err(|_| SEND_NOT_READY)?;
        if !matches!(composer_has_content(&edit, &pattern), Ok(true)) || !enabled(button)
            || focused(&edit) != Some(true) || target.destination.active().is_none() { return Ok(None); }
        Ok(Some(Ok(invoke)))
    })?;
    let Some(send) = send else {
        // An empty composer or departure after entry cannot confirm manual submission.
        return Ok(BrowserActionOutcome::Interrupted { reason: Interruption::CheckConversation });
    };
    let send = send?;
    unsafe { send.Invoke() }.map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_SUBMIT", "Chrome did not confirm Send invocation",
    ))?;
    Ok(BrowserActionOutcome::Completed)
}

#[cfg(test)]
mod tests {
    use super::{
        composer_action_ready, displayed_address_matches, empty_composer, renderer_matches,
        selected_address_matches, submission_document, wait_for_submission, web_url, Duration, Instant, Url,
        BSTR, CONVERSATION_NOT_READY, DOCUMENT_NOT_READY, RESPONSE_GENERATING, SEND_NOT_READY,
    };

    #[test]
    #[ignore = "requires Windows Chrome and an independently opened new tab"]
    fn observe_native_addition() {
        let uia = super::Automation::connect().unwrap();
        let before = uia.desktop().expect("complete native inventory");
        println!("baseline windows={} tabs={}", before.len(), before.iter().map(|w| w.tabs.len()).sum::<usize>());
        let acquired = super::wait(Instant::now() + Duration::from_secs(45), || {
            let now = uia.desktop().expect("complete follow-up");
            let index = super::addition(&before, &now, |a,b| uia.compare(a,b)).expect("continuity")?;
            println!("windows={} receiver={} tabs={}", now.len(), index, now[index].tabs.len());
            Some(super::Destination { desktop: now, receiver: index })
        });
        let destination = acquired.expect("no addition");
        let current = uia.desktop().expect("stable follow-up");
        assert!(matches!(super::addition(&destination.desktop, &current,
            |a, b| uia.compare(a, b)), Ok(None)));
        let pinned = destination.window();
        let receiver = current.iter().find(|w| w.id == pinned.id).unwrap();
        assert_eq!(uia.compare(&pinned.tabs[pinned.selected], &receiver.tabs[receiver.selected]), Some(true));
    }

    #[test]
    fn addition_requires_complete_continuity_and_one_selected_receiver() {
        let window = |pid, tabs: &[i32], selected| super::Window {
            id: (super::HWND::default(), pid), element: pid as i32, tabs: tabs.to_vec(), selected,
        };
        let same = |a: &i32, b: &i32| Some(a == b);
        let first = || window(1, &[11, 12], 0);
        let second = || window(2, &[21], 0);
        let before = [first(), second()];
        assert_eq!(super::addition(&[], &[first()], same), Err(()));
        assert_eq!(super::addition(&[], &[second()], same), Ok(Some(0)));
        assert_eq!(super::addition(&before, &[second(), first()], same), Ok(None));
        let warm = [first(), window(2, &[21, 22], 1)];
        assert_eq!(super::addition(&before, &warm, same), Ok(Some(1)));
        assert_eq!(super::addition(&before, &warm, |a, b| {
            if *a == 11 && *b == 22 { None } else { same(a, b) }
        }), Err(()));
        for conflict in [
            vec![first()], vec![first(), window(2, &[22], 0)],
            vec![first(), window(2, &[21, 22], 0)],
            vec![first(), window(2, &[21, 22, 23], 2)],
            vec![window(1, &[11, 12, 13], 2), window(2, &[21, 22], 1)],
            vec![window(1, &[11], 0), window(2, &[21, 12], 1)],
        ] {
            assert_eq!(super::addition(&before, &conflict, same), Err(()));
        }
    }

    #[test]
    fn unresolved_and_blank_tabs_do_not_hide_a_later_match() {
        let target = web_url("https://chatgpt.com/c/target").unwrap();
        let tabs = vec!["", "chatgpt.com", "https://example.org", target.as_str(), "unvisited"];
        let result = super::reuse_or_open(None, || {
            super::find_match(tabs, Instant::now() + super::DISCOVERY_WAIT, |address| {
                assert_ne!(*address, "unvisited");
                selected_address_matches(address, address.is_empty(), &target, || {
                    let pages = ["chrome://new-tab-page/", "chrome://reading-list/"];
                    renderer_matches(pages.iter(), |page| Url::parse(page).ok(), &target)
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
            let result = super::reuse_or_open(None,
                || super::find_match(tabs, deadline, |tab| *tab).map(Some),
                || { opens += 1; Ok(None) });
            assert!(matches!(result, Ok(None)));
            assert_eq!(opens, 1);
        }
    }

    #[test]
    fn direct_open_skips_discovery_and_navigation_errors_propagate() {
        let action = super::super::BrowserAction::OpenNewTab;
        assert!(matches!(super::reuse_or_open::<()>(Some(action), || panic!(), || Ok(())), Ok(())));
        let error = super::reuse_or_open::<()>(None, || None, || Err(super::BrowserFailure::new("WORK_POPUP_BROWSER_LAUNCH", "failed"))).unwrap_err();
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
            Err(RESPONSE_GENERATING), Err(SEND_NOT_READY), Ok(None::<()>)]
            .into_iter();
        let result = wait_for_submission(Instant::now() + Duration::from_secs(25), || {
            observations.next().expect("cancellation must end polling")
        });
        assert!(matches!(result, Ok(None)));
        assert!(observations.next().is_none());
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
            submission_document(address, editing, &target, docs.into_iter(), |v| Url::parse(v).ok())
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
                renderer_matches(documents.iter(), |value| Url::parse(value).ok(), &target)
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
    fn uncertainty_stops_the_current_and_subsequent_authorizations() {
        let target = web_url("https://chatgpt.com/g/g-p-test/c/abc").unwrap();
        let window = |tabs, selected| super::Window {
            id: (super::HWND::default(), 1), element: 10, tabs, selected,
        };
        let before = [window(vec![1, 2], 1)];
        for fault in ["none", "competition", "comparison", "foreground", "selection",
            "replacement", "editor", "addressless", "project"] {
            for fault_stage in 0..=2 {
                let mut document = Some(3);
                let mut editor = Some(5);
                let mut counts = [0, 0, 0];
                for (stage, count) in counts.iter_mut().enumerate() {
                    let fault = if stage == fault_stage { fault } else { "none" };
                    let now = [match fault {
                        "competition" => window(vec![1, 2, 3], 2),
                        "selection" => window(vec![1, 2], 0),
                        _ => window(vec![1, 2], 1),
                    }];
                    let same = |a: &i32, b: &i32| (fault != "comparison").then_some(a == b);
                    let authorized = wait_for_submission(Instant::now() + super::DISCOVERY_WAIT, || {
                        Ok(super::still_selected(&before, &now, 0, Some(fault != "foreground"), same)
                            .and_then(|_| submission_document(target.as_str(), false, &target,
                                [if fault == "replacement" { 4 } else { 3 }].into_iter(), |_| match fault {
                                    "addressless" => None,
                                    "project" => web_url("https://chatgpt.com/g/g-p-other/c/abc"),
                                    _ => Some(target.clone()),
                                }))
                            .and_then(|d| super::retain(&mut document, d, same).copied())
                            .and_then(|_| super::retain(&mut editor, if fault == "editor" { 6 } else { 5 }, same).copied()))
                    });
                    if !matches!(authorized, Ok(Some(_))) { break; }
                    *count += 1;
                }
                let expected = if fault == "none" { [1, 1, 1] }
                    else if fault_stage == 2 { [1, 1, 0] }
                    else if fault_stage == 1 { [1, 0, 0] }
                    else { [0, 0, 0] };
                assert_eq!(counts, expected, "{fault} at {fault_stage}");
            }
        }
    }

    #[test]
    fn pinned_elements_never_follow_replacement_or_unknown_identity() {
        let mut pinned = None;
        for next in [1, 1, 2, 0] {
            let held = super::retain(&mut pinned, next, |a, b| (*b != 0).then_some(a == b));
            assert_eq!(held.is_some(), next == 1);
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
