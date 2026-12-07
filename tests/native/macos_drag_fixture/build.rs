fn main() {
    let native = std::env::var("HUB_DRAG_FIXTURE_NATIVE").expect("fixture Swift output directory");
    println!("cargo:rerun-if-env-changed=HUB_DRAG_FIXTURE_NATIVE");
    println!("cargo:rustc-link-search=native={native}");
    tauri_build::build();
}
