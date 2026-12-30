use clipboard_win::{raw, Clipboard};
use clipboard_win::formats::{CF_UNICODETEXT, CF_TEXT, CF_OEMTEXT, CF_LOCALE};

#[test]
#[ignore = "run alone in a dedicated test process with --ignored --test-threads=1"]
fn isolated_message_clipboard() {
    // Hold the clipboard through restoration. Only snapshot supported HGLOBAL formats.
    let open = Clipboard::new().unwrap();
    let web = ["HTML Format", "Chromium internal source RFH token", "Chromium internal source URL"]
        .map(|name| raw::register_format(name).unwrap().get());
    let previous = raw::EnumFormats::new().map(|format| {
        assert!(matches!(format, CF_UNICODETEXT | CF_TEXT | CF_OEMTEXT | CF_LOCALE) || web.contains(&format),
            "Clipboard contains additional formats");
        let mut bytes = Vec::new();
        raw::get_vec(format, &mut bytes).unwrap();
        assert!(!bytes.is_empty());
        (format, bytes)
    }).collect::<Vec<_>>();
    let source = "# 안녕 🌏\n\n**A & B**\n";
    let fragment = "<h1>안녕 🌏</h1><strong>A &amp; B</strong>";
    let result = super::publish_open(&open, source, fragment);
    let mut plain = Vec::new();
    let text = raw::get_string(&mut plain);
    let mut bytes = Vec::new();
    let rich = raw::register_format("HTML Format").map(|id| raw::get_vec(id.get(), &mut bytes));
    raw::empty().unwrap();
    for (format, data) in previous { raw::set_without_clear(format, &data).unwrap(); }
    drop(open);
    result.unwrap();
    text.unwrap();
    rich.unwrap().unwrap();
    assert_eq!(plain, source.as_bytes());
    let payload = std::str::from_utf8(&bytes).unwrap();
    let offset = |name: &str| -> usize {
        payload.lines().find_map(|line| line.strip_prefix(name)).unwrap().parse().unwrap()
    };
    let html = &payload[offset("StartHTML:")..offset("EndHTML:")];
    assert!(html.starts_with("<html>") && html.ends_with("</html>"));
    assert!(html.contains(&format!("<!--StartFragment-->{fragment}<!--EndFragment-->")));
    assert_eq!(&payload[offset("StartFragment:")..offset("EndFragment:")], fragment);
}
