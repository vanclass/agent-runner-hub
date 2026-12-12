use super::recovery::{self, Cause, View};
use std::cell::RefCell;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use webview2_com::{
    BrowserProcessExitedEventHandler, ProcessFailedEventHandler,
    Microsoft::Web::WebView2::Win32::*,
};
use windows::core::{Interface, Result};

// WebView2 interfaces and removal tokens stay on their creating STA.
// The host has one main control. Its environment can outlive that control.
struct Registration {
    core: ICoreWebView2,
    process: i64,
    browser: Option<(ICoreWebView2Environment5, i64)>,
}

thread_local! {
    static ACTIVE: RefCell<Option<Registration>> = const { RefCell::new(None) };
}

impl Drop for Registration {
    fn drop(&mut self) {
        unsafe {
            let _ = self.core.remove_ProcessFailed(self.process);
            if let Some((env, token)) = self.browser.take() {
                let _ = env.remove_BrowserProcessExited(token);
            }
        }
    }
}

pub(super) fn install<R: Runtime>(main: &WebviewWindow<R>) -> tauri::Result<()> {
    let app = main.app_handle().clone();
    let surface = app.state::<View>().new_surface();
    main.on_window_event(|event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            ACTIVE.take();
        }
    });
    main.with_webview(move |view| {
        let result = unsafe {
            view.controller().CoreWebView2().and_then(|core| {
                register(&app, surface, core, view.environment())
            })
        };
        match result {
            Ok(registration) => { ACTIVE.replace(Some(registration)); }
            Err(error) => registration_error(&app, "ProcessFailed", error),
        }
    })
}

fn registration_error<R: Runtime>(app: &AppHandle<R>, event: &'static str, error: windows::core::Error) {
    let app = app.clone();
    std::thread::spawn(move || recovery::log(&app, "HUB_VIEW_HANDLER_FAILED",
        format!("{event} HRESULT {}", error.code().0), "Use Recover Hub UI from tray"));
}

unsafe fn register<R: Runtime>(app: &AppHandle<R>, surface: u64, core: ICoreWebView2,
    env: ICoreWebView2Environment) -> Result<Registration> {
    let mut pid = 0;
    core.BrowserProcessId(&mut pid)?;
    let host = app.clone();
    let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        args.ProcessFailedKind(&mut kind)?;
        let cause = match kind {
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => Cause::Unresponsive,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => Cause::RendererExit,
            COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => Cause::BrowserExit,
            COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED => Cause::GpuExit,
            _ => return Ok(()),
        };
        let mut detail = format!("view {surface} browser {pid}");
        if let Ok(extra) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
            let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON::default();
            let mut exit = 0;
            if extra.Reason(&mut reason).is_ok() && extra.ExitCode(&mut exit).is_ok() {
                detail.push_str(&format!(" reason {} exit {exit}", reason.0));
            }
        }
        recovery::request(&host, Some(surface), cause, detail);
        Ok(())
    }));
    let mut process = 0;
    core.add_ProcessFailed(&handler, &mut process)?;

    let host = app.clone();
    let browser = env.cast::<ICoreWebView2Environment5>().and_then(|env| {
        let handler = BrowserProcessExitedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_BROWSER_PROCESS_EXIT_KIND::default();
            let mut id = 0;
            args.BrowserProcessExitKind(&mut kind)?;
            args.BrowserProcessId(&mut id)?;
            if id == pid && kind == COREWEBVIEW2_BROWSER_PROCESS_EXIT_KIND_FAILED {
                recovery::request(&host, Some(surface), Cause::BrowserExit,
                    format!("view {surface} browser {pid}"));
            }
            Ok(())
        }));
        let mut token = 0;
        env.add_BrowserProcessExited(&handler, &mut token)?;
        Ok((env, token))
    }).map_err(|e| registration_error(app, "BrowserProcessExited", e)).ok();
    Ok(Registration { core, process, browser })
}
