mod chrome;
pub(crate) use chrome::track_chrome_windows;

#[derive(Clone, Copy, Debug, serde::Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum BrowserAction {
    OpenNewTab,
}

use tauri::async_runtime::{spawn_blocking, Mutex};
use tauri::{Runtime, Url, WebviewWindow};

static BROWSER_ACTION: Mutex<()> = Mutex::const_new(());

#[derive(Debug, serde::Serialize)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum BrowserActionOutcome {
    Completed,
    #[serde(rename = "completed")]
    TransitionObserved { diagnostic: Diagnostic },
    Interrupted { reason: Interruption, diagnostic: Diagnostic },
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Interruption {
    Departed,
    CheckConversation,
}

// A source fingerprint distinguishes adapter builds even when the package version is unchanged.
const BUILD: u32 = {
    let bytes = concat!(env!("CARGO_PKG_VERSION"), include_str!("work_completion_url.rs"),
        include_str!("work_completion_url/chrome.rs")).as_bytes();
    let mut hash = 2166136261u32;
    let mut index = 0;
    while index < bytes.len() {
        hash = (hash ^ bytes[index] as u32).wrapping_mul(16777619);
        index += 1;
    }
    hash
};

#[derive(Debug, serde::Serialize)]
pub struct Diagnostic {
    build: u32,
    stage: &'static str,
    condition: &'static str,
    route: &'static str,
    timeout: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    evidence: Option<Box<chrome::Evidence>>,
}

#[derive(Debug, serde::Serialize)]
pub struct BrowserFailure {
    code: &'static str,
    cause: &'static str,
    submission_uncertain: bool,
    diagnostic: Diagnostic,
    #[serde(skip)]
    interrupted: bool,
}

impl BrowserFailure {
    const fn new(code: &'static str, cause: &'static str) -> Self {
        Self { code, cause, submission_uncertain: false, interrupted: false,
            diagnostic: Diagnostic { build: BUILD, stage: "request", condition: "rejected", route: "none",
                timeout: false, evidence: None } }
    }

    const fn at(mut self, stage: &'static str, condition: &'static str) -> Self {
        self.diagnostic.stage = stage;
        self.diagnostic.condition = condition;
        self
    }

    fn interrupt(stage: &'static str, condition: &'static str) -> Self {
        let mut failure = Self::new("WORK_POPUP_BROWSER_INTERRUPTED", "Interrupted").at(stage, condition);
        failure.interrupted = true;
        failure.diagnostic.timeout = condition == "timeout";
        failure
    }

    fn finish(self, route: &'static str) -> Result<BrowserActionOutcome, Self> {
        let failure = self.with_route(route);
        if !failure.interrupted { return Err(failure); }
        let reason = if failure.submission_uncertain { Interruption::CheckConversation } else { Interruption::Departed };
        Ok(BrowserActionOutcome::Interrupted { reason, diagnostic: failure.diagnostic })
    }

    fn with_route(mut self, route: &'static str) -> Self {
        self.diagnostic.route = route;
        self
    }

    fn after_entry(mut self) -> Self {
        self.submission_uncertain = true;
        self
    }
}

#[tauri::command]
pub async fn work_completion_url<R: Runtime>(
    window: WebviewWindow<R>,
    url: String,
    revision: Option<String>,
    action: Option<BrowserAction>,
) -> Result<BrowserActionOutcome, BrowserFailure> {
    if window.label() != "main" {
        return Err(BrowserFailure::new("WORK_POPUP_BROWSER_ORIGIN", "Expected the Hub main window"));
    }
    let url = validate_request(&url, revision.as_deref(), action)?;
    run_browser_action(move || chrome::run(&url, action, revision.as_deref())).await
}

fn validate_request(url: &str, revision: Option<&str>, action: Option<BrowserAction>)
    -> Result<Url, BrowserFailure> {
    let url = web_url(url).ok_or(BrowserFailure::new(
        "WORK_POPUP_BROWSER_URL", "Expected an HTTP or HTTPS URL without credentials",
    ))?;
    if let Some(revision) = revision {
        if action.is_some() {
            return Err(BrowserFailure::new("WORK_POPUP_BROWSER_MESSAGE", "Open New Tab cannot submit a revision"));
        }
        conversation(&url).ok_or(BrowserFailure::new(
            "WORK_POPUP_BROWSER_URL", "Expected a ChatGPT conversation URL",
        ))?;
        if revision.is_empty() || revision.contains('\0') {
            return Err(BrowserFailure::new("WORK_POPUP_BROWSER_MESSAGE", "Invalid publication text"));
        }
    }
    Ok(url)
}

async fn run_browser_action(
    action: impl FnOnce() -> Result<BrowserActionOutcome, BrowserFailure> + Send + 'static,
) -> Result<BrowserActionOutcome, BrowserFailure> {
    let guard = BROWSER_ACTION.lock().await;
    spawn_blocking(move || {
        // Keep Chrome exclusive until the worker exits, even if its caller drops the reply.
        let _guard = guard;
        action()
    })
    .await
    .map_err(|_| BrowserFailure::new("WORK_POPUP_BROWSER_FAILED", "Browser worker did not complete")
        .at("worker", "incomplete").with_route("unknown"))?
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
    fn explicit_open_and_missing_publication_are_url_only() {
        let chat = "https://chatgpt.com/c/target";
        let ordinary = "https://example.org/draft?part=1#end";
        let new_tab = Some(BrowserAction::OpenNewTab);
        for action in [None, new_tab] {
            assert_eq!(validate_request(ordinary, None, action).ok(), web_url(ordinary));
            assert_eq!(validate_request(chat, None, action).ok(), web_url(chat));
        }
        assert!(validate_request(chat, Some("revision"), new_tab).is_err());
        assert!(validate_request(ordinary, Some("revision"), None).is_err());
        assert!(validate_request(chat, Some("revision"), None).is_ok());
    }

    #[test]
    fn browser_results_distinguish_interruption_from_failure_after_entry() {
        use serde_json::{json, to_value};

        assert_eq!(to_value(BrowserActionOutcome::Completed).unwrap(), json!({ "outcome": "completed" }));
        let receipt = to_value(BrowserActionOutcome::TransitionObserved { diagnostic: super::Diagnostic {
            build: super::BUILD, stage: "post_invoke", condition: "observed", route: "reused",
            timeout: false, evidence: Some(Box::default()),
        }}).unwrap();
        assert_eq!(receipt["outcome"], "completed");
        assert_eq!(receipt["diagnostic"]["condition"], "observed");
        assert!(receipt.get("delivered").is_none());
        let interrupted = BrowserFailure::interrupt("focus", "lost").after_entry().finish("reused").unwrap();
        assert_eq!(to_value(interrupted).unwrap(),
            json!({ "outcome": "interrupted", "reason": "check_conversation",
                "diagnostic": { "build": super::BUILD, "stage": "focus", "condition": "lost", "route": "reused", "timeout": false } }));
        let failure = BrowserFailure::new("WORK_POPUP_BROWSER_SEND_READY", "Send did not become ready")
            .at("send", "not_ready").after_entry();
        assert_eq!(to_value(failure).unwrap(), json!({
            "code": "WORK_POPUP_BROWSER_SEND_READY",
            "cause": "Send did not become ready",
            "submission_uncertain": true,
            "diagnostic": { "build": super::BUILD, "stage": "send", "condition": "not_ready", "route": "none", "timeout": false },
        }));
    }

    #[test]
    fn overlapping_browser_actions_keep_their_payloads_and_continue_after_failure() {
        use std::{
            future::{poll_fn, Future},
            pin::pin,
            sync::mpsc,
            task::Poll,
            time::Duration,
        };

        tauri::async_runtime::block_on(async {
            let first = ("https://chatgpt.com/c/first".to_owned(), "first revision".to_owned());
            let second = ("https://chatgpt.com/c/second".to_owned(), "second revision".to_owned());
            let (processed, actions) = mpsc::channel();
            let (started, first_started) = mpsc::channel();
            let (release, finish_first) = mpsc::channel();
            let first_action = tauri::async_runtime::spawn(run_browser_action({
                let (payload, processed) = (first.clone(), processed.clone());
                move || {
                    started.send(()).unwrap();
                    finish_first.recv_timeout(Duration::from_secs(5)).unwrap();
                    processed.send(payload).unwrap();
                    Err(BrowserFailure::new("TEST_FAILURE", "First browser action failed"))
                }
            }));
            first_started.recv_timeout(Duration::from_secs(5)).unwrap();
            let payload = second.clone();
            let mut second_action = pin!(run_browser_action(move || {
                processed.send(payload).unwrap();
                BrowserFailure::interrupt("navigation", "departed").finish("dispatched")
            }));
            poll_fn(|cx| {
                assert!(second_action.as_mut().poll(cx).is_pending());
                Poll::Ready(())
            })
            .await;
            release.send(()).unwrap();
            assert_eq!(first_action.await.unwrap().unwrap_err().code, "TEST_FAILURE");
            assert!(matches!(second_action.await,
                Ok(BrowserActionOutcome::Interrupted { reason: Interruption::Departed, .. })));
            assert_eq!(actions.try_iter().collect::<Vec<_>>(), [first, second]);
        });
    }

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
