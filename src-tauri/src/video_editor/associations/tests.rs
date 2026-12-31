use super::*;

struct Fixture(String, RegKey);

impl Drop for Fixture {
    fn drop(&mut self) {
        HKCU.delete_subkey_all(&self.0).unwrap();
        assert_eq!(HKCU.open_subkey(&self.0).unwrap_err().kind(), io::ErrorKind::NotFound);
    }
}

fn fixture() -> Fixture {
    let name = format!(r"Software\HubVideoTest-{}-{:?}", std::process::id(), std::thread::current().id());
    let (key, disposition) = HKCU.create_subkey(&name).unwrap();
    assert_eq!(disposition, REG_CREATED_NEW_KEY);
    Fixture(name, key)
}

fn read(user: &RegKey, path: &str, name: &str) -> String {
    user.open_subkey(path).unwrap().get_value(name).unwrap()
}

#[test]
fn refresh_after_move_and_remove_only_owned_values() {
    let fixture = fixture();
    let user = &fixture.1;
    let (apps, _) = user.create_subkey(REGISTERED).unwrap();
    apps.set_value("Other", &"foreign").unwrap();
    for ext in EXTENSIONS {
        let (key, _) = user.create_subkey(format!(r"Software\Classes\.{ext}")).unwrap();
        key.set_value("", &"Other").unwrap();
        key.create_subkey("OpenWithProgids").unwrap().0.set_value("Other", &"").unwrap();
    }
    let first = r"C:\한 글 & (1)\Hub.exe";
    let moved = r"D:\영상 #\Moved %1 %L %TEMP% Hub.exe";
    for exe in [first, first, moved] {
        assert_eq!(update(user, Some(exe)), Outcome::Registered);
        assert_eq!(read(user, REGISTERED, APP), CAPS);
        assert_eq!(read(user, CAPS, "ApplicationIcon"), icon(exe));
        for ext in EXTENSIONS {
            let id = prog_id(ext);
            let path = format!(r"Software\Classes\{id}");
            assert_eq!(read(user, &format!(r"{path}\shell\open\command"), ""), format!("\"{exe}\" --video-editor \"%1\""));
            assert_eq!(read(user, &format!(r"{path}\Application"), "ApplicationName"), APP);
            assert_eq!(read(user, &format!(r"Software\Classes\.{ext}\OpenWithProgids"), &id), "");
            assert_eq!(read(user, &format!(r"{CAPS}\FileAssociations"), &format!(".{ext}")), id);
        }
    }
    let path = format!(r"Software\Classes\{}\shell\open\command", prog_id("mov"));
    let (key, _) = user.create_subkey(path).unwrap();
    key.delete_value("").unwrap();
    assert_eq!(update(user, Some(moved)), Outcome::Registered);
    assert_eq!(key.get_value::<String, _>("").unwrap(), command(moved));
    key.set_value("Other", &"preserve").unwrap();
    for _ in 0..2 {
        assert_eq!(update(user, None), Outcome::Removed);
        assert!(apps.get_raw_value(APP).is_err());
        assert_eq!(read(user, REGISTERED, "Other"), "foreign");
        assert!(user.open_subkey(PRODUCT).is_err());
        assert_eq!(key.get_value::<String, _>("Other").unwrap(), "preserve");
        for ext in EXTENSIONS {
            let base = format!(r"Software\Classes\.{ext}");
            assert_eq!(read(user, &base, ""), "Other");
            let open = user.open_subkey(format!(r"{base}\OpenWithProgids")).unwrap();
            assert!(open.get_raw_value(prog_id(ext)).is_err());
            assert!(open.get_raw_value("Other").is_ok());
        }
    }
}

#[test]
fn interrupted_publish_and_registered_application_conflict() {
    let fixture = fixture();
    let user = &fixture.1;
    let exe = Some(r"C:\Hub.exe");
    format_registration(user, "mov", exe).unwrap();
    let (apps, _) = user.create_subkey(REGISTERED).unwrap();
    apps.set_value(APP, &"foreign").unwrap();
    assert_eq!(update(user, exe), Outcome::Partial);
    assert_eq!(read(user, REGISTERED, APP), "foreign");
    assert!(user.open_subkey(PRODUCT).is_err());
    apps.delete_value(APP).unwrap();
    assert_eq!(update(user, exe), Outcome::Registered);
    format_registration(user, "mp4", None).unwrap();
    assert_eq!(update(user, None), Outcome::Removed);
    for ext in EXTENSIONS {
        assert!(user.open_subkey(format!(r"Software\Classes\{}", prog_id(ext))).is_err());
    }
}

#[test]
fn collision_cannot_overwrite_or_remove_foreign_commands() {
    let fixture = fixture();
    let user = &fixture.1;
    let path = format!(r"Software\Classes\{}\shell\open\command", prog_id("mov"));
    let (key, _) = user.create_subkey(&path).unwrap();
    key.set_value("", &"other").unwrap();
    assert_eq!(update(user, Some(r"C:\Hub.exe")), Outcome::Partial);
    assert_eq!(read(user, &path, ""), "other");
    assert!(user.open_subkey(CAPS).is_err());
    drop(key);
    user.delete_subkey_all(format!(r"Software\Classes\{}", prog_id("mov"))).unwrap();
    assert_eq!(update(user, Some(r"C:\Hub.exe")), Outcome::Registered);
    user.create_subkey(&path).unwrap().0.set_value("", &"changed").unwrap();
    assert_eq!(update(user, None), Outcome::Partial);
    assert_eq!(read(user, &path, ""), "changed");
}
