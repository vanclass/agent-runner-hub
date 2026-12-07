use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{webview::PageLoadEvent, DragDropEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};

#[link(name = "HubDragFixture")]
extern "C" {
    fn run_hub_drag_fixture(webview: *mut std::ffi::c_void);
}

fn main() {
    let started = AtomicBool::new(false);
    tauri::Builder::default()
        .on_window_event(|_, event| {
            match event {
                WindowEvent::DragDrop(DragDropEvent::Enter { paths, .. }) => {
                    println!("TAURI_ENTER {}", serde_json::json!({ "paths": paths }));
                }
                WindowEvent::DragDrop(DragDropEvent::Drop { paths, position, .. }) => {
                    println!(
                        "TAURI_DROP {}",
                        serde_json::json!({ "paths": paths, "x": position.x, "y": position.y })
                    );
                }
                WindowEvent::DragDrop(DragDropEvent::Leave) => println!("TAURI_LEAVE"),
                _ => {}
            }
        })
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "fixture", WebviewUrl::App("index.html".into()))
                .title("Hub Drag Fixture Destination")
                .inner_size(360.0, 220.0)
                .resizable(false)
                .incognito(true)
                .on_page_load(move |window, load| {
                    if load.event() == PageLoadEvent::Finished
                        && !started.swap(true, Ordering::SeqCst)
                    {
                        window
                            .with_webview(|webview| unsafe {
                                run_hub_drag_fixture(webview.inner());
                            })
                            .expect("fixture WKWebView");
                    }
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("fixture Tauri event loop");
}
