//! Mouse presses outside the shaped popup never reach its nonactivating WebView.
use std::{
    cell::{Cell, RefCell},
    io,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::{null, null_mut},
    sync::Arc,
    thread,
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WAIT_OBJECT_0, WPARAM},
    System::Threading::{CreateEventW, SetEvent, INFINITE},
    UI::WindowsAndMessaging::{
        CallNextHookEx, GetAncestor, GetWindowLongPtrW, MsgWaitForMultipleObjectsEx,
        PeekMessageW, PostQuitMessage, SetWindowsHookExW, UnhookWindowsHookEx, WindowFromPoint,
        GA_ROOT, GWLP_HINSTANCE, HC_ACTION, MSG, MSLLHOOKSTRUCT, MWMO_INPUTAVAILABLE,
        PM_REMOVE, QS_ALLINPUT, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_MBUTTONDOWN, WM_QUIT,
        WM_RBUTTONDOWN, WM_XBUTTONDOWN,
    },
};

thread_local! {
    // One reusable popup on the window thread. Only its dedicated hook thread uses TARGET.
    static WATCH: RefCell<Option<Watch>> = const { RefCell::new(None) };
    static TARGET: Cell<HWND> = const { Cell::new(null_mut()) };
}

struct Watch {
    key: (u32, u32),
    stop: Arc<OwnedHandle>,
    pump: thread::JoinHandle<()>,
}

pub fn clear() {
    if let Some(watch) = WATCH.take() {
        unsafe { SetEvent(watch.stop.as_raw_handle()); }
        let _ = watch.pump.join();
    }
}

pub fn update(hwnd: HWND, key: Option<(u32, u32)>,
    outside: impl FnOnce(io::Result<()>) + Send + 'static) -> io::Result<()> {
    if WATCH.with_borrow(|watch| watch.as_ref().map(|w| w.key)) == key {
        return Ok(());
    }
    clear();
    let Some(key) = key else { return Ok(()) };
    let handle = unsafe { CreateEventW(null(), 1, 0, null()) };
    if handle.is_null() { return Err(io::Error::last_os_error()); }
    let stop = Arc::new(unsafe { OwnedHandle::from_raw_handle(handle) });
    let signal = stop.clone();
    let target = hwnd as usize;
    let pump = thread::Builder::new().name("toast-menu".into()).spawn(move || {
        let result = observe(target as HWND, &signal);
        if !matches!(result, Ok(false)) {
            // Never wait for the UI thread from the hook or during its teardown.
            tauri::async_runtime::spawn(async move { outside(result.map(|_| ())); });
        }
    })?;
    WATCH.set(Some(Watch { key, stop, pump }));
    Ok(())
}

unsafe extern "system" fn mouse(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && matches!(message as u32,
        WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_XBUTTONDOWN) {
        // Defer every popup hit (including other cards) to DOM pointerdown. The native
        // hit test accounts for transparent gaps, window movement and overlapping apps.
        let point = unsafe { (*(data as *const MSLLHOOKSTRUCT)).pt };
        if unsafe { GetAncestor(WindowFromPoint(point), GA_ROOT) } != TARGET.get() {
            unsafe { PostQuitMessage(0); }
        }
    }
    unsafe { CallNextHookEx(null_mut(), code, message, data) }
}

fn observe(hwnd: HWND, stop: &OwnedHandle) -> io::Result<bool> {
    TARGET.set(hwnd);
    unsafe {
        let module = GetWindowLongPtrW(hwnd, GWLP_HINSTANCE);
        let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), module as _, 0);
        if hook.is_null() { return Err(io::Error::last_os_error()); }
        let result = pump(stop);
        if UnhookWindowsHookEx(hook) == 0 { return Err(io::Error::last_os_error()); }
        result
    }
}

fn pump(stop: &OwnedHandle) -> io::Result<bool> {
    let mut message = MSG::default();
    loop {
        let status = unsafe { MsgWaitForMultipleObjectsEx(1, &stop.as_raw_handle(),
            INFINITE, QS_ALLINPUT, MWMO_INPUTAVAILABLE) };
        if status == WAIT_OBJECT_0 { return Ok(false); }
        if status != WAIT_OBJECT_0 + 1 { return Err(io::Error::last_os_error()); }
        while unsafe { PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) } != 0 {
            if message.message == WM_QUIT { return Ok(true); }
        }
    }
}
