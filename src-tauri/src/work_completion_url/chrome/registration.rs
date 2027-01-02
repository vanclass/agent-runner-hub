use super::*;
use super::super::{Diagnostic, Interruption, BUILD};
use windows::Win32::System::Ole::{
    SafeArrayDestroy, SafeArrayGetElement, SafeArrayGetLBound, SafeArrayGetUBound,
};

type Identity = Vec<i32>;

// Only the retained card carries this evidence across command apartments.
#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct Baseline {
    window: Identity,
    tab: Identity,
    document: Identity,
    last_user: Identity,
}

fn identity(element: &IUIAutomationElement) -> Option<Identity> {
    unsafe {
        let array = element.GetRuntimeId().ok()?;
        if array.is_null() { return None; }
        let read = || {
            let first = SafeArrayGetLBound(array, 1).ok()?;
            let last = SafeArrayGetUBound(array, 1).ok()?;
            if last < first { return None; }
            (first..=last).map(|index| {
                let mut part = 0i32;
                SafeArrayGetElement(array, &index, (&raw mut part).cast()).ok()?;
                Some(part)
            }).collect()
        };
        let result = read();
        SafeArrayDestroy(array).ok()?;
        result
    }
}

// Chrome's raw view places each user bubble immediately after its author heading.
// Both authors share a parent, so searching that parent's text would include replies.
fn user_headings(uia: &Automation, document: &IUIAutomationElement) -> Option<Vec<IUIAutomationElement>> {
    unsafe {
        let names = ["You said:", "내가 한 말:"].map(|name| {
            uia.client.CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(BSTR::from(name))).ok()
        });
        if names.iter().any(Option::is_none) { return None; }
        let names = uia.client.CreateOrConditionFromNativeArray(&names).ok()?;
        let mut headings = Vec::new();
        for element in uia.elements(document, TreeScope_Descendants, &names).ok()? {
            if !uia.in_budget() { return None; }
            if has_class(&element, "sr-only")? && element.CurrentControlType().ok()? == UIA_TextControlTypeId {
                headings.push(element);
            }
        }
        Some(headings)
    }
}

fn has_class(element: &IUIAutomationElement, token: &str) -> Option<bool> {
    let classes = unsafe { element.CurrentClassName().ok()? };
    Some(String::try_from(&classes).ok()?.split_ascii_whitespace().any(|class| class == token))
}

fn bubble(uia: &Automation, heading: &IUIAutomationElement) -> Option<IUIAutomationElement> {
    let message = unsafe { uia.client.RawViewWalker().ok()?.GetNextSiblingElement(heading).ok()? };
    has_class(&message, "bg-user-message")?.then_some(message)
}

fn appended<'a, T>(anchor: &Identity, headings: &'a [T], read: impl Fn(&T) -> Option<Identity>)
    -> Result<Option<&'a T>, &'static str> {
    let mut iter = headings.iter().rev();
    let latest = iter.next().ok_or("incomplete")?;
    if read(latest).ok_or("incomplete")? == *anchor { return Ok(None); }
    let previous = iter.next().and_then(read).ok_or("identity_mismatch")?;
    if previous != *anchor { return Err("identity_mismatch"); }
    Ok(Some(latest))
}

fn matches_revision(uia: &Automation, heading: &IUIAutomationElement, revision: &str)
    -> Result<bool, &'static str> {
    // Chrome exposes these groups only in raw view. FindAll on the bubble may
    // return no controls. Require a single branch down to the plain text.
    let mut node = bubble(uia, heading).ok_or("incomplete")?;
    unsafe {
        let walker = uia.client.RawViewWalker().map_err(|_| "incomplete")?;
        while uia.in_budget() {
            let first = walker.GetFirstChildElement(&node).map_err(|_| "incomplete")?;
            let last = walker.GetLastChildElement(&node).map_err(|_| "incomplete")?;
            require_match(uia.compare(&first, &last), "ambiguous")?;
            if first.CurrentControlType().map_err(|_| "incomplete")? == UIA_TextControlTypeId {
                return Ok(first.CurrentName().map_err(|_| "incomplete")? == revision);
            }
            node = first;
        }
    }
    Err("incomplete")
}

impl Baseline {
    pub(super) fn capture(uia: &Automation, target: &SubmissionTarget) -> Option<Self> {
        let document = target.document.as_ref()?;
        let headings = user_headings(uia, document)?;
        let last = headings.last()?;
        bubble(uia, last)?;
        Some(Self {
            window: identity(&target.destination.window)?,
            tab: identity(&target.destination.tab.element)?,
            document: identity(document)?,
            last_user: identity(last)?,
        })
    }

    fn observe(&self, uia: &Automation, destination: &Destination, url: &Url, revision: &str,
        obs: &mut Observation) -> Result<bool, &'static str> {
        let (address, editing, docs) = destination.submission_page(uia, obs)?;
        let page = submission_document(obs, &address, editing, url, docs.into_iter(), value)?;
        obs.check = "document";
        obs.retained = identity(&page).map(|id| id == self.document);
        require_match(obs.retained, "identity_mismatch")?;
        obs.check = "registration";
        let headings = user_headings(uia, &page).ok_or("incomplete")?;
        let Some(latest) = appended(&self.last_user, &headings, identity)? else { return Ok(false); };
        let matched = matches_revision(uia, latest, revision)?;
        destination.observe_active(obs)?;
        obs.check = "registration";
        Ok(matched)
    }

    fn destination(&self, uia: &Automation) -> Option<Destination> {
        for (hwnd, pid) in chrome_handles()? {
            let Some(window) = uia.chrome_window(hwnd, pid) else { continue };
            if identity(&window).as_ref() != Some(&self.window) { continue; }
            let tab = uia.selected_tab(&window).ok()?;
            if identity(&tab.element)? != self.tab || !activate_window(hwnd, Instant::now() + ACTIVATION_WAIT) {
                return None;
            }
            return Some(Destination { hwnd, window, tab, request_pending: false });
        }
        None
    }
}

pub(super) fn recheck(uia: &Automation, url: &Url, revision: Option<&str>, baseline: Option<Baseline>)
    -> Result<BrowserActionOutcome, BrowserFailure> {
    let missing = BrowserFailure::interrupt("registration", "unavailable").after_entry();
    let (Some(revision), Some(baseline)) = (revision, baseline) else { return Err(missing); };
    let destination = baseline.destination(uia).ok_or(missing)?;
    Ok(confirm(uia, &destination, url, revision, baseline, "reused",
        Evidence { phase: "post", ..Default::default() }))
}

pub(super) fn confirm(uia: &Automation, destination: &Destination, url: &Url, revision: &str,
    baseline: Baseline, route: &'static str, mut evidence: Evidence) -> BrowserActionOutcome {
    let deadline = Instant::now() + DISCOVERY_WAIT;
    uia.probe_until.set(Some(deadline));
    let mut condition = "not_observed";
    let observed = wait(deadline, || {
        evidence.terminal = Observation { document: true, ..Default::default() };
        match baseline.observe(uia, destination, url, revision, &mut evidence.terminal) {
            Ok(true) => Some(true),
            Ok(false) => { condition = "not_observed"; None }
            Err("incomplete") => { condition = "incomplete"; None }
            Err(why) => { condition = why; Some(false) }
        }
    });
    let diagnostic = Diagnostic {
        build: BUILD, stage: "registration", route, timeout: observed.is_none(),
        condition: if observed == Some(true) { "observed" } else { condition },
        evidence: Some(Box::new(evidence)),
    };
    if observed == Some(true) {
        BrowserActionOutcome::MessageRegistered { diagnostic }
    } else {
        BrowserActionOutcome::Interrupted {
            reason: Interruption::CheckConversation, diagnostic, baseline: Some(baseline),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_new_user_after_the_anchor_can_register() {
        let anchor = vec![1];
        let new = vec![2];
        let other = vec![3];
        let observed = |turns: &[Identity]| appended(&anchor, turns, |id| Some(id.clone()))
            .map(|candidate| candidate.cloned());
        assert_eq!(observed(&[anchor.clone()]), Ok(None));
        assert_eq!(observed(&[anchor.clone(), new.clone()]), Ok(Some(new.clone())));
        assert!(observed(&[other.clone(), new.clone()]).is_err());
        assert!(observed(&[new]).is_err());
        assert!(observed(&[]).is_err());
        assert!(appended(&anchor, &[other], |_| None).is_err());
    }

    #[test]
    #[ignore = "read-only, requires a marked owned Chrome conversation with two identical synthetic prompts"]
    fn controlled_registration() {
        let marker = std::env::var("HUB_CHAT_MARKER").unwrap();
        assert!(marker.starts_with("HubRegistration-"));
        let revision = std::env::var("HUB_SYNTHETIC_REVISION").unwrap();
        let uia = Automation::connect().unwrap();
        let window = unique(uia.chrome_windows().unwrap().into_iter().filter(|(_, window)| {
            unsafe { window.CurrentName() }.is_ok_and(|name| name.to_string().starts_with(&marker))
        })).expect("one owned Chrome window").1;
        let page = unique(uia.visible_documents(&window).unwrap().into_iter().filter(|page| {
            unsafe { page.CurrentName() }.is_ok_and(|name| name == marker.as_str())
        })).expect("one marked document");
        let headings = user_headings(&uia, &page).unwrap();
        let [first, second] = headings.as_slice() else { panic!("expected two user turns") };
        assert!(matches_revision(&uia, first, &revision).unwrap());
        assert!(matches_revision(&uia, second, &revision).unwrap());
        assert!(!matches_revision(&uia, second, "different").unwrap());
        let latest = identity(second).unwrap();
        assert!(appended(&latest, &headings, identity).unwrap().is_none());
        let next = appended(&identity(first).unwrap(), &headings, identity).unwrap().unwrap();
        assert_eq!(identity(next).unwrap(), latest);
    }
}
