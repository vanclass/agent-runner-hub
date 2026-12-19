use super::super::{Group, Process, Views};
use super::WebViewRequest;
use std::{cell::Cell, rc::Rc, sync::mpsc, time::Instant};
use tauri::{Manager, Runtime, WebviewWindow};
use webview2_com::{
    GetProcessExtendedInfosCompletedHandler,
    Microsoft::Web::WebView2::Win32::*,
};
use windows::{core::Interface, Win32::{Foundation::HWND, UI::WindowsAndMessaging::{GetAncestor, GetWindowTextW, GA_ROOT}}};

// Roles from the WebView2 process model. Every process except a renderer serves the whole environment.
pub(super) fn role(kind: COREWEBVIEW2_PROCESS_KIND) -> &'static str {
    match kind {
        COREWEBVIEW2_PROCESS_KIND_BROWSER => "browser",
        COREWEBVIEW2_PROCESS_KIND_RENDERER => "renderer",
        COREWEBVIEW2_PROCESS_KIND_GPU => "gpu",
        COREWEBVIEW2_PROCESS_KIND_UTILITY => "utility",
        COREWEBVIEW2_PROCESS_KIND_SANDBOX_HELPER => "sandboxHelper",
        COREWEBVIEW2_PROCESS_KIND_PPAPI_PLUGIN => "ppapiPlugin",
        COREWEBVIEW2_PROCESS_KIND_PPAPI_BROKER => "ppapiBroker",
        _ => "unknown",
    }
}

// Matches each renderer frame's main frame with a Hub view's main frame. `None` frames mean the
// runtime did not report frames. A frame whose root could not be resolved is `None` in the list.
pub(super) fn associate(role: &str, frames: Option<&[Option<u32>]>, views: &[(u32, String)]) -> Views {
    let views_of = |kind| Views { kind, windows: Vec::new() };
    match role {
        "renderer" => {}
        "unknown" => return views_of("unidentified"),
        _ => return views_of("shared"),
    }
    let Some(frames) = frames else { return views_of("unavailable") };
    let mut matched = std::collections::HashSet::new();
    let mut windows = Vec::new();
    let mut unmatched = frames.is_empty();
    for frame in frames {
        match frame.and_then(|id| views.iter().find(|(main, _)| *main == id)) {
            Some((id, title)) if matched.insert(*id) => windows.push(title.clone()),
            Some(_) => {}
            None => unmatched = true,
        }
    }
    let kind = match (matched.len(), unmatched) {
        (0, _) => "unidentified",
        (1, false) => "window",
        _ => "shared",
    };
    Views { kind, windows }
}

// Main-frame IDs and window titles of the Hub views, read on the UI thread in dispatch order.
pub(super) fn views<R: Runtime>(window: &WebviewWindow<R>, deadline: Instant) -> Vec<(u32, String)> {
    let (tx, rx) = mpsc::channel();
    let mut expected = 0;
    for view in window.app_handle().webview_windows().into_values() {
        let tx = tx.clone();
        let label = view.label().to_string();
        let dispatched = view.with_webview(move |platform| unsafe {
            let controller = platform.controller();
            let mut id = 0;
            let mut parent = HWND::default();
            let known = controller.CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_20>())
                .and_then(|core| core.FrameId(&mut id))
                .and_then(|_| controller.ParentWindow(&mut parent))
                .is_ok();
            // The controller's parent is an untitled container inside the top-level window.
            let mut title = [0u16; 256];
            let length = GetWindowTextW(GetAncestor(parent, GA_ROOT), &mut title).max(0) as usize;
            let title = Some(String::from_utf16_lossy(&title[..length])).filter(|title| !title.is_empty());
            let _ = tx.send((known && id != 0).then(|| (id, title.unwrap_or(label))));
        });
        if dispatched.is_ok() {
            expected += 1;
        }
    }
    drop(tx);
    (0..expected)
        .map_while(|_| rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).ok())
        .flatten()
        .collect()
}

unsafe fn root(frame: ICoreWebView2FrameInfo) -> Option<u32> {
    let mut frame = frame.cast::<ICoreWebView2FrameInfo2>().ok()?;
    // Frame trees are shallow. The bound only stops a malformed parent chain.
    for _ in 0..64 {
        let mut kind = COREWEBVIEW2_FRAME_KIND_UNKNOWN;
        frame.FrameKind(&mut kind).ok()?;
        if kind == COREWEBVIEW2_FRAME_KIND_MAIN_FRAME {
            let mut id = 0;
            frame.FrameId(&mut id).ok()?;
            return Some(id);
        }
        frame = frame.ParentFrameInfo().ok()?.cast().ok()?;
    }
    None
}

unsafe fn frames(entry: &ICoreWebView2ProcessExtendedInfo) -> Option<Vec<Option<u32>>> {
    let iterator = entry.AssociatedFrameInfos().ok()?.GetIterator().ok()?;
    let mut frames = Vec::new();
    loop {
        let mut current = Default::default();
        iterator.HasCurrent(&mut current).ok()?;
        if !current.as_bool() {
            return Some(frames);
        }
        frames.push(iterator.GetCurrent().ok().and_then(|frame| root(frame)));
        let mut more = Default::default();
        iterator.MoveNext(&mut more).ok()?;
    }
}

fn process(pid: i32, kind: Option<COREWEBVIEW2_PROCESS_KIND>, frames: Option<&[Option<u32>]>,
    views: &[(u32, String)]) -> Process {
    let mut process = Process::new(pid as u32);
    let role = kind.map_or("unknown", role);
    process.role = Some(role);
    process.views = Some(associate(role, frames, views));
    process
}

unsafe fn identity(info: Option<&ICoreWebView2ProcessInfo>) -> Option<(i32, Option<COREWEBVIEW2_PROCESS_KIND>)> {
    let info = info?;
    let mut pid = 0;
    if info.ProcessId(&mut pid).is_err() || pid <= 0 {
        return None;
    }
    let mut kind = COREWEBVIEW2_PROCESS_KIND_BROWSER;
    Some((pid, info.Kind(&mut kind).is_ok().then_some(kind)))
}

unsafe fn extended(infos: &ICoreWebView2ProcessExtendedInfoCollection, views: &[(u32, String)]) -> Group {
    let mut count = 0;
    if infos.Count(&mut count).is_err() {
        return Group::default();
    }
    let mut group = Group { complete: count > 0, ..Group::default() };
    for index in 0..count {
        let entry = infos.GetValueAtIndex(index).ok();
        let Some((pid, kind)) = identity(entry.as_ref().and_then(|entry| entry.ProcessInfo().ok()).as_ref()) else {
            group.complete = false;
            continue;
        };
        let frames = entry.as_ref().and_then(|entry| frames(entry));
        group.processes.push(process(pid, kind, frames.as_deref(), views));
    }
    group
}

unsafe fn basic(env: &ICoreWebView2Environment, views: &[(u32, String)]) -> Group {
    let Ok(infos) = env.cast::<ICoreWebView2Environment8>().and_then(|env| env.GetProcessInfos()) else {
        return Group::default();
    };
    let mut count = 0;
    if infos.Count(&mut count).is_err() {
        return Group::default();
    }
    let mut group = Group { complete: count > 0, ..Group::default() };
    for index in 0..count {
        let Some((pid, kind)) = identity(infos.GetValueAtIndex(index).ok().as_ref()) else {
            group.complete = false;
            continue;
        };
        group.processes.push(process(pid, kind, None, views));
    }
    group
}

// Runs on the UI thread. The extended query completes asynchronously on the same thread.
pub(super) fn processes(env: ICoreWebView2Environment, views: Vec<(u32, String)>, request: WebViewRequest) {
    unsafe {
        let Ok(extended_env) = env.cast::<ICoreWebView2Environment13>() else {
            let _ = request.tx.send(basic(&env, &views));
            return;
        };
        let pending = Rc::new(Cell::new(Some(request)));
        let owner = pending.clone();
        let views = Rc::new(views);
        let fallback = views.clone();
        let handler = GetProcessExtendedInfosCompletedHandler::create(Box::new(move |result, infos| {
            if let Some(request) = owner.take() {
                let group = match (result, infos) {
                    (Ok(()), Some(infos)) => extended(&infos, &views),
                    _ => Group::default(),
                };
                let _ = request.tx.send(group);
            }
            Ok(())
        }));
        if extended_env.GetProcessExtendedInfos(&handler).is_err() {
            if let Some(request) = pending.take() {
                let _ = request.tx.send(basic(&env, &fallback));
            }
        }
    }
}
