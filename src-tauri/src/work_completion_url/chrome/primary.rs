use std::sync::Mutex;
use windows::Win32::{
    Foundation::HWND,
    UI::{
        Accessibility::{SetWinEventHook, HWINEVENTHOOK},
        WindowsAndMessaging::{
            GetClassNameW, GetForegroundWindow, EVENT_OBJECT_CREATE, EVENT_OBJECT_DESTROY,
            WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS,
        },
    },
};

#[derive(Default)]
struct Order {
    primary: Option<usize>,
    // Only handles with actual creation events belong here.
    created: Vec<usize>,
}

static ORDER: Mutex<Order> = Mutex::new(Order { primary: None, created: Vec::new() });

impl Order {
    fn remove(&mut self, id: usize) {
        self.created.retain(|&h| h != id);
        if self.primary == Some(id) { self.primary = None; }
    }

    fn select(&mut self, eligible: &[usize], active: usize) -> Option<usize> {
        if self.primary.is_some_and(|h| eligible.contains(&h)) { return self.primary; }
        // Windows predating the hook have no recoverable relative order.
        // Use the active one, then a stable handle tie-break, never Z-order.
        self.primary = eligible.iter().copied()
            .filter(|h| !self.created.contains(h))
            .min_by_key(|&h| (h != active, h))
            .or_else(|| self.created.iter().copied().find(|h| eligible.contains(h)));
        self.primary
    }
}

#[cfg(test)]
mod tests {
    use super::Order;

    #[test]
    fn observed_creation_order_survives_foreground_changes_and_closure() {
        let mut order = Order { created: vec![8, 5, 3], primary: None };
        assert_eq!(order.select(&[3, 5, 8], 3), Some(8));
        assert_eq!(order.select(&[5, 8, 3], 5), Some(8));
        order.remove(8);
        assert_eq!(order.select(&[3, 5], 3), Some(5));
        assert_eq!(order.select(&[], 0), None);
    }

    #[test]
    fn preexisting_windows_have_no_claimed_creation_order() {
        let mut order = Order::default();
        assert_eq!(order.select(&[6, 2], 6), Some(6));
        order.created.push(1);
        assert_eq!(order.select(&[1, 2, 6], 1), Some(6));
        order.remove(6);
        assert_eq!(order.select(&[1, 2], 1), Some(2));
        assert_eq!(order.created, [1]);
        assert_eq!(Order::default().select(&[6, 2], 0), Some(2));
    }
}

pub(super) fn select(eligible: &[usize]) -> Option<usize> {
    ORDER.lock().unwrap_or_else(|e| e.into_inner())
        .select(eligible, unsafe { GetForegroundWindow() }.0 as usize)
}

// Register on the Hub message loop. Windows removes the out-of-context
// hook when this thread exits. No COM access or tab work in the callback.
pub(crate) fn track_chrome_windows() {
    // Capture the foreground candidate before Hub takes focus. The first
    // eligible-window snapshot checks its identity before using it.
    let active = unsafe { GetForegroundWindow() };
    if !active.is_invalid() {
        ORDER.lock().unwrap_or_else(|e| e.into_inner()).primary = Some(active.0 as usize);
    }
    let hook = unsafe {
        SetWinEventHook(EVENT_OBJECT_CREATE, EVENT_OBJECT_DESTROY, None, Some(on_window),
            0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS)
    };
    if hook.is_invalid() {
        eprintln!("Chrome window events unavailable. Using observed windows only.");
    }
}

unsafe extern "system" fn on_window(_: HWINEVENTHOOK, event: u32, hwnd: HWND,
    object: i32, child: i32, _: u32, _: u32) {
    if object != 0 || child != 0 || hwnd.is_invalid() { return; }
    let id = hwnd.0 as usize;
    if event == EVENT_OBJECT_DESTROY {
        ORDER.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    } else {
        let mut class = [0; 64];
        let n = unsafe { GetClassNameW(hwnd, &mut class) };
        if class[..n as usize].iter().copied().eq("Chrome_WidgetWin_1".encode_utf16()) {
            ORDER.lock().unwrap_or_else(|e| e.into_inner()).created.push(id);
        }
    }
}
