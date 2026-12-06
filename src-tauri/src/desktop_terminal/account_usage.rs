use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub(super) const TOPIC: &str = "account.usage.changed";
const REFRESH: &str = "account_usage.refresh";
const LIST: &str = "account_usage.reset_credits.list";
const CONSUME: &str = "account_usage.reset_credits.consume";
const SAFE_INTEGER: i64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Account { agent_id: String, profile_name: String }

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "account_usage.refresh")]
    Refresh { api_version: u32, account: Account },
    #[serde(rename = "account_usage.reset_credits.list")]
    List { api_version: u32, account: Account },
    #[serde(rename = "account_usage.reset_credits.consume")]
    Consume { api_version: u32, account: Account, credit_id: String },
}

fn exact(value: &str) -> bool { !value.is_empty() && value.trim() == value }
fn timestamp(value: &Value) -> bool { value.as_f64().is_some_and(|seconds| seconds > 0.0) }
fn count(value: &Value) -> Option<i64> {
    value.as_i64().filter(|count| (0..=SAFE_INTEGER).contains(count))
}

impl Request {
    pub fn operation(&self) -> &'static str {
        match self { Self::Refresh { .. } => REFRESH, Self::List { .. } => LIST, Self::Consume { .. } => CONSUME }
    }

    fn identity(&self) -> (u32, &Account) {
        match self {
            Self::Refresh { api_version, account } | Self::List { api_version, account }
            | Self::Consume { api_version, account, .. } => (*api_version, account),
        }
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        let (version, account) = self.identity();
        if version != 1 || !exact(&account.profile_name)
            || !matches!(account.agent_id.as_str(), "codex" | "claude")
            || matches!(self, Self::Consume { credit_id, .. } if !exact(credit_id)) {
            return Err("Invalid account usage request");
        }
        Ok(())
    }

    pub fn response(&self, packet: &Value) -> Result<Response, &'static str> {
        let invalid = "Unverified account usage result";
        let (_, account) = self.identity();
        let accepted = packet["status"] == "accepted";
        let has_payload = accepted || packet.get("consume").is_some() || packet.get("post_refresh").is_some();
        if (has_payload || packet.get("account").is_some())
            && (packet["account"]["agent_id"] != account.agent_id.as_str()
                || packet["account"]["profile_name"] != account.profile_name.as_str()) {
            return Err(invalid);
        }
        if !has_payload { return Ok(Response::default()); }
        let mut response = Response::default();
        match self {
            Self::Refresh { .. } => {
                let observation = project(&packet["observation"]).ok_or(invalid)?;
                if observation["agent_id"] != account.agent_id.as_str()
                    || observation["profile_name"] != account.profile_name.as_str() { return Err(invalid); }
                response.observation = Some(observation);
            }
            Self::List { .. } => {
                response.reset_credits = Some(CreditList::read(&packet["reset_credits"]).ok_or(invalid)?);
            }
            Self::Consume { .. } => {
                let consume = &packet["consume"];
                response.consume = Some(Consume {
                    sent: consume["sent"].as_bool().ok_or(invalid)?,
                    outcome_unknown: consume["outcome_unknown"].as_bool().ok_or(invalid)?,
                    available: consume["status"] == "available",
                    outcome: match consume["outcome"].as_str() {
                        Some("reset") => Some(Outcome::Reset),
                        Some("alreadyRedeemed") => Some(Outcome::AlreadyRedeemed),
                        Some("nothingToReset") => Some(Outcome::NothingToReset),
                        Some("noCredit") => Some(Outcome::NoCredit),
                        _ => None,
                    },
                    code: super::result_code(consume),
                });
                let post = &packet["post_refresh"];
                if !post.is_null() {
                    response.post_refresh = Some(PostRefresh {
                        reset_credits: (post["status"] == "accepted")
                            .then(|| CreditList::read(&post["reset_credits"])).flatten(),
                        code: super::result_code(post),
                    });
                }
            }
        }
        Ok(response)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Capability {
    version: u32,
    operations: Vec<String>,
    refresh_providers: Vec<String>,
    reset_credit_providers: Vec<String>,
}

impl Capability {
    pub fn read(value: &Value) -> Option<Self> {
        let mut capability: Self = serde_json::from_value(value.clone()).ok()?;
        capability.operations.retain(|op| matches!(op.as_str(), REFRESH | LIST | CONSUME));
        (capability.version == 1 && !capability.operations.is_empty()).then_some(capability)
    }

    pub fn supports(&self, request: &Request) -> bool {
        let (_, account) = request.identity();
        let providers = match request {
            Request::Refresh { .. } => &self.refresh_providers,
            _ if account.agent_id == "codex" => &self.reset_credit_providers,
            _ => return false,
        };
        providers.contains(&account.agent_id) && self.operations.iter().any(|op| op == request.operation())
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Response {
    observation: Option<Value>,
    reset_credits: Option<CreditList>,
    consume: Option<Consume>,
    post_refresh: Option<PostRefresh>,
}

#[derive(Clone, Debug, Serialize)]
struct CreditList { available_reset_credits: i64, entries: Vec<Credit> }

impl CreditList {
    fn read(value: &Value) -> Option<Self> {
        Some(Self {
            available_reset_credits: count(&value["available_reset_credits"])?,
            entries: value["entries"].as_array()?.iter().map(Credit::read).collect::<Option<_>>()?,
        })
    }
}

#[derive(Clone, Debug, Serialize)]
struct Credit {
    credit_id: String, title: String, description: String,
    expires_at: Option<f64>, expiry_unavailable: bool,
}

impl Credit {
    fn read(value: &Value) -> Option<Self> {
        let expiry = value.get("expires_at")?;
        Some(Self {
            credit_id: value["credit_id"].as_str().filter(|id| exact(id))?.into(),
            title: value["title"].as_str()?.into(),
            description: value["description"].as_str()?.into(),
            expires_at: if expiry.is_null() { None } else { Some(expiry.as_f64()?) },
            expiry_unavailable: value["expiry_unavailable"].as_bool()?,
        })
    }
}

#[derive(Clone, Debug, Serialize)]
struct Consume { sent: bool, outcome_unknown: bool, available: bool, outcome: Option<Outcome>, code: Option<String> }

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Outcome { Reset, AlreadyRedeemed, NothingToReset, NoCredit }

#[derive(Clone, Debug, Serialize)]
struct PostRefresh { reset_credits: Option<CreditList>, code: Option<String> }

pub(super) fn project(payload: &Value) -> Option<Value> {
    let agent_id = payload["agent_id"].as_str().filter(|value| !value.is_empty())?;
    let profile_name = payload["profile_name"].as_str().filter(|value| !value.is_empty())?;
    let account_label = payload["account_label"].as_str().filter(|value| !value.is_empty())?;
    let observed_at = payload["observed_at_unix_us"].as_i64()
        .filter(|value| (-SAFE_INTEGER..=SAFE_INTEGER).contains(value))?;
    let fields = payload["observations"].as_object()?;
    let mut observations = serde_json::Map::new();
    for (field, value) in fields {
        let valid = match field.as_str() {
            "five_hour_remaining_percent" | "weekly_remaining_percent" | "account_credit_balance" =>
                value.is_string(),
            "five_hour_resets_at" | "weekly_resets_at" | "nearest_reset_credit_expires_at" => timestamp(value),
            "reset_credit_expiry_unavailable" => value.is_boolean(),
            "available_reset_credits" => count(value).is_some(),
            _ => continue,
        };
        if !valid && !value.is_null() {
            return None;
        }
        observations.insert(field.clone(), value.clone());
    }
    (!observations.is_empty()).then(|| json!({
        "agent_id": agent_id,
        "profile_name": profile_name,
        "account_label": account_label,
        "observed_at_unix_us": observed_at,
        "observations": observations,
    }))
}
