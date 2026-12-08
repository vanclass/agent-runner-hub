use super::{conversation, web_url, BrowserActionOutcome, BrowserFailure, Interruption};
use crate::window_activation::{ActivationError, Foreground, ACTIVATION_WAIT};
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

fn activate_window(foreground: &mut Foreground, hwnd: HWND, deadline: Instant) -> Result<bool, BrowserFailure> {
    let result = (|| {
        foreground.ready(hwnd.0, deadline)?;
        if unsafe { IsIconic(hwnd).as_bool() } {
            if !unsafe { ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE).as_bool() } {
                if !unsafe { IsWindow(Some(hwnd)).as_bool() } { return Err(ActivationError::Departed); }
                return Err(ActivationError::Failed("ShowWindowAsync returned 0 while restoring Chrome".into()));
            }
            foreground.restored(hwnd.0, deadline)?;
        }
        foreground.activate(hwnd.0, deadline)
    })();
    activation_result(result)
}

fn activation_result(result: Result<(), ActivationError>) -> Result<bool, BrowserFailure> {
    match result {
        Ok(()) => Ok(true),
        Err(ActivationError::Departed) => Ok(false),
        Err(ActivationError::Failed(detail)) => Err(ACTIVATE_FAILED.with_detail(detail)),
    }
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
    "WORK_POPUP_BROWSER_TAB", "Could not determine whether the URL is already open in Chrome",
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

fn selected(tab: &IUIAutomationSelectionItemPattern) -> Option<bool> {
    unsafe { Some(tab.CurrentIsSelected().ok()?.as_bool()) }
}

fn select_tab(tab: &IUIAutomationSelectionItemPattern) -> Option<()> {
    unsafe { tab.Select().ok() }
}

#[derive(Clone)]
struct ChromeTab {
    element: IUIAutomationElement,
    selection: IUIAutomationSelectionItemPattern,
}

enum TabSearch<T> {
    Found(T),
    Absent,
    Incomplete,
    Departed,
}

type ChromeDestination = (HWND, IUIAutomationElement, ChromeTab);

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
        let root = unsafe { self.client.GetRootElement().ok()? };
        let candidates = self.find(&root, TreeScope_Children, UIA_ClassNamePropertyId,
            VARIANT::from(BSTR::from("Chrome_WidgetWin_1"))).ok()?;
        let mut windows = Vec::new();
        for window in candidates {
            let hwnd = unsafe { window.CurrentNativeWindowHandle().ok()? };
            if hwnd.is_invalid() || !unsafe { IsWindowVisible(hwnd).as_bool() } { continue; }
            let pid = u32::try_from(unsafe { window.CurrentProcessId().ok()? }).ok()?;
            if chrome_process(pid)? { windows.push((hwnd, window)); }
        }
        let foreground = unsafe { GetForegroundWindow() };
        windows.sort_by_key(|(hwnd, _)| *hwnd != foreground);
        Some(windows)
    }

    fn matching_window(&self, url: &Url, foreground: &mut Foreground) -> Result<TabSearch<ChromeDestination>, BrowserFailure> {
        let Some(windows) = self.chrome_windows() else { return Ok(TabSearch::Incomplete); };
        let deadline = Instant::now() + DISCOVERY_WAIT;
        for (hwnd, window) in &windows {
            if Instant::now() >= deadline { return Ok(TabSearch::Incomplete); }
            if let Some(tab) = self.selected_destination(window, url) {
                if !activate_window(foreground, *hwnd, deadline.min(Instant::now() + ACTIVATION_WAIT))? {
                    return Ok(TabSearch::Departed);
                }
                return Ok(TabSearch::Found((*hwnd, window.clone(), tab)));
            }
        }
        let mut complete = true;
        let mut activation_failure = None;
        for (hwnd, window) in windows {
            if Instant::now() >= deadline { return Ok(TabSearch::Incomplete); }
            match activate_window(foreground, hwnd, deadline.min(Instant::now() + ACTIVATION_WAIT)) {
                Ok(true) => {}
                Ok(false) => return Ok(TabSearch::Departed),
                Err(failure) => {
                    activation_failure.get_or_insert(failure);
                    continue;
                }
            }
            match self.scan_tabs(hwnd, &window, url, deadline) {
                TabSearch::Found(tab) => return Ok(TabSearch::Found((hwnd, window, tab))),
                TabSearch::Absent => {}
                TabSearch::Incomplete => complete = false,
                TabSearch::Departed => return Ok(TabSearch::Departed),
            }
        }
        if let Some(failure) = activation_failure { return Err(failure); }
        Ok(if complete { TabSearch::Absent } else { TabSearch::Incomplete })
    }

    fn visible_documents<'a>(&'a self, window: &'a IUIAutomationElement)
        -> Option<impl Iterator<Item = IUIAutomationElement> + 'a> {
        Some(self.controls_of_type(window, UIA_DocumentControlTypeId).ok()?.into_iter()
            .filter(move |candidate| visible(candidate) && self.native_branch(candidate, window, false) == Some(true)))
    }

    fn renderer_document(&self, window: &IUIAutomationElement, target: &Url)
        -> RendererDocument<IUIAutomationElement> {
        let Some(documents) = self.visible_documents(window) else {
            return RendererDocument::Unavailable;
        };
        identify_renderer(documents, |document| value(document).and_then(|value| Url::parse(&value).ok()), target)
    }

    fn omnibox(&self, window: &IUIAutomationElement) -> Option<(String, bool)> {
        let edits = self.controls_of_type(window, UIA_EditControlTypeId).ok()?;
        let bar = unique(edits.into_iter().filter(|edit| self.native_branch(edit, window, true) == Some(true)))?;
        Some((value(&bar)?, unsafe { bar.CurrentHasKeyboardFocus().ok()?.as_bool() }))
    }

    fn address_matches(&self, window: &IUIAutomationElement, target: &Url) -> Option<bool> {
        let (address, editing) = self.omnibox(window)?;
        selected_address_matches(&address, editing, target, || {
            self.renderer_document(window, target).address_matches()
        })
    }

    fn selected_destination(&self, window: &IUIAutomationElement, target: &Url) -> Option<ChromeTab> {
        let tab = self.active_tab(window)?;
        (self.address_matches(window, target) == Some(true) && selected(&tab.selection) == Some(true))
            .then_some(tab)
    }

    fn selected_window(&self, target: &Url) -> Option<ChromeDestination> {
        self.chrome_windows()?.into_iter().find_map(|(hwnd, window)| {
            let tab = self.selected_destination(&window, target)?;
            Some((hwnd, window, tab))
        })
    }

    fn native_tab_controls(&self, window: &IUIAutomationElement, kind: UIA_CONTROLTYPE_ID)
        -> Option<Vec<IUIAutomationElement>> {
        let mut native = Vec::new();
        for control in self.controls_of_type(window, kind).ok()? {
            if self.native_branch(&control, window, false)? { native.push(control); }
        }
        Some(native)
    }

    fn scan_tabs(&self, hwnd: HWND, window: &IUIAutomationElement, target: &Url, deadline: Instant)
        -> TabSearch<ChromeTab> {
        let Some(native_tabs) = self.native_tab_controls(window, UIA_TabItemControlTypeId) else {
            return TabSearch::Incomplete;
        };
        let mut tabs = Vec::new();
        let mut complete = true;
        for element in native_tabs {
            let pattern: windows::core::Result<IUIAutomationSelectionItemPattern> =
                unsafe { element.GetCurrentPatternAs(UIA_SelectionItemPatternId) };
            match pattern.ok().and_then(|selection| Some((selected(&selection)?, ChromeTab { element, selection }))) {
                Some(tab) => tabs.push(tab),
                None => complete = false,
            }
        }
        self.scan_unselected(hwnd, window, target, deadline, tabs, complete)
    }

    fn scan_unselected(&self, hwnd: HWND, window: &IUIAutomationElement, target: &Url, deadline: Instant,
        tabs: Vec<(bool, ChromeTab)>, mut complete: bool) -> TabSearch<ChromeTab> {
        let Some((original_index, _)) = unique(tabs.iter().enumerate().filter(|(_, (active, _))| *active))
        else { return TabSearch::Incomplete; };
        let original = &tabs[original_index].1;
        let active_matches = self.address_matches(window, target);
        match self.tab_is_active(window, original, hwnd) {
            Some(true) if active_matches == Some(true) => return TabSearch::Found(original.clone()),
            Some(true) => {}
            Some(false) => return TabSearch::Departed,
            None => return TabSearch::Incomplete,
        }
        let mut current = original;
        for (was_selected, tab) in &tabs {
            if *was_selected { continue; }
            if Instant::now() >= deadline { complete = false; break; }
            match self.tab_is_active(window, current, hwnd) {
                Some(true) => {}
                Some(false) => return TabSearch::Departed,
                None => return TabSearch::Incomplete,
            }
            if select_tab(&tab.selection).is_none() { return TabSearch::Incomplete; }
            match self.observe_selected_tab(hwnd, window, tab, target, deadline) {
                TabSearch::Found(()) => return TabSearch::Found(tab.clone()),
                TabSearch::Absent => current = tab,
                TabSearch::Incomplete => {
                    complete = false;
                    if self.tab_is_active(window, tab, hwnd) == Some(true) { current = tab; }
                    else if Instant::now() < deadline && self.tab_is_active(window, current, hwnd) == Some(true) {
                        continue;
                    }
                    break;
                }
                TabSearch::Departed => return TabSearch::Departed,
            }
        }
        match self.tab_is_active(window, current, hwnd) {
            Some(true) => {}
            Some(false) => return TabSearch::Departed,
            None => return TabSearch::Incomplete,
        }
        if !std::ptr::eq(current, original) && select_tab(&original.selection).is_none() {
            return TabSearch::Incomplete;
        }
        // The initially selected tab can also be restoring. Give its unknown
        // address the remaining discovery time before declaring the scan incomplete.
        if active_matches.is_none() {
            match self.observe_selected_tab(hwnd, window, original, target, deadline) {
                TabSearch::Found(()) => return TabSearch::Found(original.clone()),
                TabSearch::Absent => {}
                TabSearch::Incomplete => return TabSearch::Incomplete,
                TabSearch::Departed => return TabSearch::Departed,
            }
        } else if selected(&original.selection) != Some(true) {
            return TabSearch::Incomplete;
        }
        if complete && self.has_collapsed_group(window) == Some(false) { TabSearch::Absent }
        else { TabSearch::Incomplete }
    }

    fn observe_selected_tab(&self, hwnd: HWND, window: &IUIAutomationElement, tab: &ChromeTab,
        target: &Url, deadline: Instant) -> TabSearch<()> {
        let selection_deadline = deadline.min(Instant::now() + SELECTION_WAIT);
        match poll(selection_deadline, || {
            if foreground_matches(hwnd) == Some(false) { return Some(TabSearch::Departed); }
            (selected(&tab.selection) == Some(true)).then_some(TabSearch::Found(()))
        }) {
            Some(TabSearch::Found(())) => {}
            Some(TabSearch::Departed) => return TabSearch::Departed,
            _ => return TabSearch::Incomplete,
        }

        // Native selection can settle before Chrome can expose the tab's address.
        poll(deadline, || {
            if !self.tab_is_active(window, tab, hwnd)? { return Some(TabSearch::Departed); }
            let matches = self.address_matches(window, target)?;
            if !self.tab_is_active(window, tab, hwnd)? { return Some(TabSearch::Departed); }
            if Instant::now() >= deadline { return Some(TabSearch::Incomplete); }
            Some(if matches { TabSearch::Found(()) } else { TabSearch::Absent })
        }).unwrap_or(TabSearch::Incomplete)
    }

    fn has_collapsed_group(&self, window: &IUIAutomationElement) -> Option<bool> {
        for group in self.native_tab_controls(window, UIA_TabControlTypeId)? {
            unsafe {
                if let Ok(pattern) = group.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
                    if pattern.CurrentExpandCollapseState().ok()? == ExpandCollapseState_Collapsed {
                        return Some(true);
                    }
                }
            }
        }
        Some(false)
    }

    fn composer(&self, document: &IUIAutomationElement) -> Option<(IUIAutomationElement, IUIAutomationValuePattern)> {
        let mut editors = self.controls_of_type(document, UIA_EditControlTypeId).ok()?.into_iter()
            .filter(|edit| visible(edit) && enabled(edit))
            .filter_map(|edit| {
                let pattern = value_pattern(&edit).ok()?;
                (!unsafe { pattern.CurrentIsReadOnly().ok()?.as_bool() }).then_some((edit, pattern))
            });
        let first = editors.next()?;
        let Some(second) = editors.next() else {
            let id = unsafe { first.0.CurrentAutomationId().ok()? };
            return (id != "pending-conversation-input").then_some(first);
        };
        unique([first, second].into_iter().chain(editors).filter(|(edit, _)| unsafe {
            edit.CurrentAutomationId().is_ok_and(|id| id == "prompt-textarea")
        }))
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

    fn active_tab(&self, window: &IUIAutomationElement)
        -> Option<ChromeTab> {
        let mut active = None;
        for tab in self.native_tab_controls(window, UIA_TabItemControlTypeId)? {
            let pattern = unsafe { tab.GetCurrentPatternAs(UIA_SelectionItemPatternId).ok()? };
            if selected(&pattern)? {
                if active.is_some() { return None; }
                active = Some(ChromeTab { element: tab, selection: pattern });
            }
        }
        active
    }

    fn tab_is_active(&self, window: &IUIAutomationElement, tab: &ChromeTab, hwnd: HWND) -> Option<bool> {
        if !foreground_matches(hwnd)? { return Some(false); }
        selected(&tab.selection).or_else(|| {
            let active = self.active_tab(window)?;
            unsafe { self.client.CompareElements(&tab.element, &active.element).ok().map(|same| same.as_bool()) }
        })
    }
}

enum RendererDocument<T> {
    Matching(T),
    Addressless(T),
    Conflicting(Url),
    Unavailable,
}

impl<T> RendererDocument<T> {
    fn address_matches(&self) -> Option<bool> {
        match self {
            Self::Matching(_) => Some(true),
            Self::Conflicting(_) => Some(false),
            Self::Addressless(_) | Self::Unavailable => None,
        }
    }
}

fn submission_document<T>(address: &str, editing: bool, target: &Url, renderer: RendererDocument<T>,
    renderer_confirmed: bool) -> Result<Option<T>, BrowserFailure> {
    if !editing && temporary_address(address) { return Err(DOCUMENT_NOT_READY); }
    let address_matches = selected_address_matches(address, editing, target, || renderer.address_matches());
    match (address_matches, renderer) {
        (Some(true), RendererDocument::Matching(document) | RendererDocument::Addressless(document)) =>
            Ok(Some(document)),
        (Some(false), RendererDocument::Conflicting(loaded)) if !editing => {
            // A different loaded page can confirm a navigation. A lone omnibox
            // change while the renderer is absent or still on the target cannot.
            let without_scheme = loaded.as_str().split_once("://").map(|(_, rest)| rest);
            let agrees = address == loaded.as_str()
                || (matches!(loaded.scheme(), "http" | "https") && without_scheme.is_some_and(|rest| {
                    let rest = rest.strip_prefix("www.").unwrap_or(rest);
                    address == rest || rest.strip_suffix('/') == Some(address)
                }))
                || (!address.contains('…') && displayed_address_matches(address, &loaded)
                    .unwrap_or(renderer_confirmed));
            if agrees { Ok(None) } else { Err(DOCUMENT_NOT_READY) }
        }
        (Some(true), _) | (_, RendererDocument::Unavailable | RendererDocument::Conflicting(_)) =>
            Err(DOCUMENT_NOT_READY),
        _ => Err(TARGET_FAILED),
    }
}

fn identify_renderer<T>(documents: impl Iterator<Item = T>, renderer_url: impl Fn(&T) -> Option<Url>, target: &Url)
    -> RendererDocument<T> {
    let mut documents = documents.peekable();
    let Some(first) = documents.next() else { return RendererDocument::Unavailable; };
    // A single Chrome document wrapper may have no address of its own.
    if documents.peek().is_none() {
        return match renderer_url(&first) {
            Some(loaded) if is_target(&loaded, target) => RendererDocument::Matching(first),
            Some(loaded) if temporary_address(loaded.as_str()) => RendererDocument::Unavailable,
            Some(loaded) => RendererDocument::Conflicting(loaded),
            None => RendererDocument::Addressless(first),
        };
    }
    // Ancillary Chrome documents can be visible beside the selected renderer.
    unique(std::iter::once(first).chain(documents)
        .filter(|document| renderer_url(document).is_some_and(|loaded| is_target(&loaded, target))))
        .map_or(RendererDocument::Unavailable, RendererDocument::Matching)
}

pub(super) fn run(url: &Url, revision: Option<&str>, expected_foreground: isize)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let mut foreground = Foreground::new(Some(expected_foreground));
    let uia = Automation::connect().map_err(|_| UIA_FAILED)?;
    let (hwnd, window, tab) = match uia.matching_window(url, &mut foreground)? {
        TabSearch::Found(existing) => existing,
        TabSearch::Incomplete => return Err(TAB_UNAVAILABLE),
        TabSearch::Departed => return Ok(BrowserActionOutcome::Interrupted { reason: Interruption::Departed }),
        TabSearch::Absent => {
            if !activation_result(foreground.confirm_origin(Instant::now() + ACTIVATION_WAIT))? {
                return Ok(BrowserActionOutcome::Interrupted { reason: Interruption::Departed });
            }
            open(url)?;
            if revision.is_none() { return Ok(BrowserActionOutcome::Completed); }
            let destination = wait(Instant::now() + DISCOVERY_WAIT, || uia.selected_window(url))
                .ok_or(TARGET_FAILED)?;
            if !activate_window(&mut foreground, destination.0, Instant::now() + ACTIVATION_WAIT)? {
                return Ok(BrowserActionOutcome::Interrupted { reason: Interruption::Departed });
            }
            destination
        }
    };
    if let Some(revision) = revision {
        let target = SubmissionTarget { hwnd, window: &window, url, tab, renderer_confirmed: false };
        submit(&uia, target, revision)
    } else if uia.tab_is_active(&window, &tab, hwnd) == Some(false) {
        Ok(BrowserActionOutcome::Interrupted { reason: Interruption::Departed })
    } else if uia.address_matches(&window, url) == Some(true) {
        Ok(BrowserActionOutcome::Completed)
    } else {
        Err(TAB_UNAVAILABLE)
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
    hwnd: HWND,
    window: &'a IUIAutomationElement,
    url: &'a Url,
    tab: ChromeTab,
    renderer_confirmed: bool,
}

impl SubmissionTarget<'_> {
    fn is_foreground(&self) -> Result<bool, BrowserFailure> {
        foreground_matches(self.hwnd).ok_or(TARGET_FAILED)
    }

    fn document(&mut self, uia: &Automation) -> Result<Option<IUIAutomationElement>, BrowserFailure> {
        if !uia.tab_is_active(self.window, &self.tab, self.hwnd).ok_or(TARGET_FAILED)? {
            return Ok(None);
        }
        let (address, editing) = uia.omnibox(self.window).ok_or(TARGET_FAILED)?;
        let renderer = uia.renderer_document(self.window, self.url);
        let renderer_matches = matches!(renderer, RendererDocument::Matching(_));
        let document = submission_document(&address, editing, self.url, renderer, self.renderer_confirmed)?;
        self.renderer_confirmed |= renderer_matches && document.is_some();
        Ok(document)
    }
}

fn submit(uia: &Automation, mut target: SubmissionTarget<'_>, revision: &str)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let mut focus_requested = None;
    let input = wait_for_submission(Instant::now() + Duration::from_secs(30), || {
        let Some(document) = target.document(uia)? else { return Ok(None); };
        let (edit, pattern) = uia.composer(&document).ok_or(NOT_READY)?;
        uia.conversation_ready(&edit)?;
        let has_focus = || unsafe { edit.CurrentHasKeyboardFocus() }.is_ok_and(|focused| focused.as_bool());
        if !has_focus() {
            if focus_requested.as_ref().is_some_and(|previous| uia.same(previous, &edit)) {
                return Err(FOCUS_NOT_ACQUIRED);
            }
            let Some(current) = target.document(uia)? else { return Ok(None); };
            if !uia.same(&document, &current) { return Err(DOCUMENT_NOT_READY); }
            if !target.is_foreground()? { return Ok(None); }
            unsafe { edit.SetFocus() }.map_err(|_| FOCUS_REJECTED)?;
            focus_requested = Some(edit.clone());
            // Continue in this poll when Chrome has already applied focus.
            if !has_focus() { return Err(FOCUS_NOT_ACQUIRED); }
        }
        let draft = unsafe { pattern.CurrentValue() }.map_err(|_| NOT_READY)?;
        let draft = String::try_from(&draft).map_err(|_| NOT_READY)?;
        let has_draft = !empty_composer(&draft, || range_text(&edit))
            || uia.send_buttons(&document).map_err(|_| NOT_READY)?
                .iter().any(|button| visible(button) && enabled(button));
        let Some(current) = target.document(uia)? else { return Ok(None); };
        if !uia.same(&document, &current) { return Err(DOCUMENT_NOT_READY); }
        if !has_focus() { return Err(FOCUS_NOT_ACQUIRED); }
        if !target.is_foreground()? { return Ok(None); }
        Ok(Some((pattern, has_draft)))
    })?;

    let Some((pattern, has_draft)) = input else {
        return Ok(BrowserActionOutcome::Interrupted { reason: Interruption::Departed });
    };
    if has_draft { return Err(HAS_DRAFT); }
    unsafe { pattern.SetValue(&BSTR::from(revision)) }.map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_INPUT", "Chrome rejected the revision input",
    ))?;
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
        let Some(document) = target.document(uia)? else { return Ok(None); };
        let (edit, pattern) = uia.composer(&document).ok_or(NOT_READY)?;
        if !composer_has_content(&edit, &pattern)? {
            // SetValue can complete before Chrome exposes the edited content.
            return if saw_content { Ok(None) } else { Err(INPUT_NOT_OBSERVED) };
        }
        saw_content = true;

        let mut candidates = uia.send_buttons(&document).map_err(|_| SEND_NOT_READY)?.into_iter()
            .filter(|button| visible(button) && enabled(button));
        let button = candidates.next().ok_or(SEND_NOT_READY)?;
        if candidates.next().is_some() { return Err(SEND_AMBIGUOUS); }
        let invoke = unsafe { button.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) }
            .map_err(|_| SEND_NOT_READY)?;
        let Some(current) = target.document(uia)? else { return Ok(None); };
        if !uia.same(&document, &current) { return Err(DOCUMENT_NOT_READY); }
        if !composer_has_content(&edit, &pattern)? { return Ok(None); }
        if !enabled(&button) { return Err(SEND_NOT_READY); }
        if !target.is_foreground()? { return Ok(None); }
        Ok(Some(invoke))
    })?;
    let Some(send) = send else {
        // An empty composer or departure after entry cannot confirm manual submission.
        return Ok(BrowserActionOutcome::Interrupted { reason: Interruption::CheckConversation });
    };
    unsafe { send.Invoke() }.map_err(|_| BrowserFailure::new(
        "WORK_POPUP_BROWSER_SUBMIT", "Chrome did not confirm Send invocation",
    ))?;
    Ok(BrowserActionOutcome::Completed)
}

#[cfg(test)]
mod tests {
    use super::{
        composer_action_ready, displayed_address_matches, empty_composer, identify_renderer,
        selected_address_matches, submission_document, wait_for_submission, web_url, Duration, Instant, Url,
        BSTR, CONVERSATION_NOT_READY, DOCUMENT_NOT_READY, RESPONSE_GENERATING, SEND_NOT_READY, TARGET_FAILED,
    };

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
    fn submission_document_prefers_the_matching_renderer_among_visible_documents() {
        let target = web_url("https://chatgpt.com/g/g-p-example/c/target").unwrap();
        let renderer = "https://chatgpt.com/g/g-p-example/c/target/";
        let other = "https://chatgpt.com/g/g-p-other/c/target";
        let select = |documents: Vec<&'static str>| {
            let document = identify_renderer(documents.into_iter(), |address| Url::parse(address).ok(), &target);
            submission_document(target.as_str(), false, &target, document, false)
                .map(|document| document.unwrap())
        };

        assert_eq!(select(vec!["chrome://find/", renderer]).ok(), Some(renderer));
        assert_eq!(select(vec![other, renderer]).ok(), Some(renderer));
        assert_eq!(select(vec![""]).ok(), Some(""));
        assert_eq!(select(vec![other]).err().unwrap().code, DOCUMENT_NOT_READY.code);
        for ambiguous in [vec![], vec!["", ""], vec![renderer, renderer], vec![other, ""]] {
            assert_eq!(select(ambiguous).err().unwrap().code, "WORK_POPUP_BROWSER_DOCUMENT");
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
                identify_renderer(documents.iter(), |value| Url::parse(value).ok(), &target)
                    .address_matches()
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
    fn submission_waits_for_restored_identity_and_cancels_on_confirmed_navigation() {
        let target = web_url("https://chatgpt.com/c/target").unwrap();
        let other = "https://chatgpt.com/c/other";
        let observe = |address, editing, documents: &[&'static str], confirmed| {
            let renderer = identify_renderer(documents.iter().copied(), |url| Url::parse(url).ok(), &target);
            submission_document(address, editing, &target, renderer, confirmed)
                .map_err(|failure| failure.code)
        };

        for address in ["", "about:blank", "chrome-error://chromewebdata/", other] {
            assert_eq!(observe(address, false, &[], false), Err(DOCUMENT_NOT_READY.code));
        }
        assert_eq!(observe(other, false, &["https://chatgpt.com/c/target"], true), Err(TARGET_FAILED.code));
        assert_eq!(observe("chatgpt.com", false, &[other], false), Err(DOCUMENT_NOT_READY.code));
        assert_eq!(observe(other, false, &[other], false), Ok(None));
        assert_eq!(observe("example.org", false, &["https://www.example.org/"], false), Ok(None));
        assert_eq!(observe(other, true, &[other], true), Err(DOCUMENT_NOT_READY.code));
        assert_eq!(observe("chrome://settings/", false, &["chrome://settings/"], true), Ok(None));
        assert_eq!(observe("chatgpt.com", false, &["https://chatgpt.com/c/target/"], false),
            Ok(Some("https://chatgpt.com/c/target/")));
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
