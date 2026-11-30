use serde_json::{Value, json};

pub(super) const TOPIC: &str = "account.usage.changed";

pub(super) fn project(payload: &Value) -> Option<Value> {
    const SAFE_INTEGER: i64 = 9_007_199_254_740_991;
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
            "five_hour_resets_at" | "weekly_resets_at" =>
                value.as_f64().is_some_and(|seconds| seconds > 0.0),
            "available_reset_credits" =>
                value.as_i64().is_some_and(|count| (0..=SAFE_INTEGER).contains(&count)),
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
