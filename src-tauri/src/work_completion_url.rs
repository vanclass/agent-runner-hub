mod chrome;

use std::sync::Mutex;
use tauri::{Runtime, Url, WebviewWindow};

static BROWSER_ACTION: Mutex<()> = Mutex::new(());

#[derive(serde::Serialize)]
pub struct BrowserFailure {
    code: &'static str,
    cause: &'static str,
}

impl BrowserFailure {
    const fn new(code: &'static str, cause: &'static str) -> Self {
        Self { code, cause }
    }
}

#[tauri::command]
pub async fn work_completion_url<R: Runtime>(
    window: WebviewWindow<R>,
    url: String,
    revision: Option<String>,
) -> Result<(), BrowserFailure> {
    if window.label() != "main" {
        return Err(BrowserFailure::new("WORK_POPUP_BROWSER_ORIGIN", "Expected the Hub main window"));
    }
    let url = web_url(&url).ok_or(BrowserFailure::new(
        "WORK_POPUP_BROWSER_URL", "Expected an HTTP or HTTPS URL without credentials",
    ))?;
    if let Some(revision) = &revision {
        conversation(&url).ok_or(BrowserFailure::new(
            "WORK_POPUP_BROWSER_URL", "Expected a ChatGPT conversation URL",
        ))?;
        if revision.is_empty() || revision.contains('\0') {
            return Err(BrowserFailure::new("WORK_POPUP_BROWSER_MESSAGE", "Invalid publication text"));
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _action = BROWSER_ACTION.try_lock().map_err(|_| BrowserFailure::new(
            "WORK_POPUP_BROWSER_BUSY", "A work-completion browser action is already active",
        ))?;
        chrome::run(&url, revision.as_deref())
    })
    .await
    .map_err(|_| BrowserFailure::new("WORK_POPUP_BROWSER_FAILED", "Browser worker did not complete"))?
}

fn web_url(value: &str) -> Option<Url> {
    if !(value.starts_with("https://") || value.starts_with("http://"))
        || value.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\')
    {
        return None;
    }
    let url = Url::parse(value).ok()?;
    (url.has_host() && url.username().is_empty() && url.password().is_none()).then_some(url)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Conversation<'a> {
    project: Option<&'a str>,
    id: &'a str,
}

fn conversation(url: &Url) -> Option<Conversation<'_>> {
    if url.scheme() != "https" || url.host_str() != Some("chatgpt.com") || url.port().is_some() {
        return None;
    }
    let path = url.path().strip_suffix('/').unwrap_or(url.path());
    let mut segments = path.strip_prefix('/')?.split('/');
    let project = match segments.next()? {
        "c" => None,
        "g" => {
            let project = segments.next()?.strip_prefix("g-p-")?;
            if !path_id(project) || segments.next()? != "c" {
                return None;
            }
            // ChatGPT can include a display slug after the 32-digit Project ID.
            let id = match project.split_once('-') {
                Some((id, _)) if id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit()) => id,
                _ => project,
            };
            Some(id)
        }
        _ => return None,
    };
    let id = segments.next()?;
    (path_id(id) && segments.next().is_none()).then_some(Conversation { project, id })
}

fn path_id(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_targets_match_complete_conversation_and_project_identity() {
        let parse = |url: &str| web_url(url).and_then(|url| {
            conversation(&url).map(|target| (target.project.map(str::to_owned), target.id.to_owned()))
        });
        let project = "0123456789abcdef0123456789abcdef";
        let expected = Some((Some(project.to_owned()), "revision-chat".to_owned()));
        for suffix in ["", "-name-of-project"] {
            assert_eq!(parse(&format!("https://chatgpt.com/g/g-p-{project}{suffix}/c/revision-chat?x=1")), expected);
        }
        assert_ne!(parse("https://chatgpt.com/c/revision-chat"), expected);
        for url in [
            "https://chatgpt.com.example/c/revision-chat", "https://chatgpt.com:8443/c/revision-chat",
            "http://chatgpt.com/c/revision-chat", "https://user@chatgpt.com/c/revision-chat",
            "https://chatgpt.com/share/revision-chat", "https://chatgpt.com/c/revision-chat/extra",
            "https://chatgpt.com/g/g-p-project/project",
        ] {
            assert_eq!(parse(url), None, "{url}");
        }
    }
}
