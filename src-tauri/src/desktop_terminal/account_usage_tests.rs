use super::*;

fn capability() -> Value {
    json!({"version":1,
        "operations":["account_usage.refresh","account_usage.reset_credits.list","account_usage.reset_credits.consume","future"],
        "refresh_providers":["codex","claude"],"reset_credit_providers":["codex"]})
}

fn request(operation: &str, account: &Value, credit: Option<&str>) -> features::Request {
    let mut body = json!({"operation":operation,"api_version":1,"account":account});
    if let Some(credit) = credit { body["credit_id"] = json!(credit); }
    serde_json::from_value(json!({"feature":"account_usage","request":body})).unwrap()
}

fn connected() -> Protocol {
    let mut p = ready();
    p.snapshot.features.discover(&json!({"account_usage":capability()}));
    p
}

#[test]
fn refresh_uses_exact_profile_and_projects_the_same_evidence_as_push() {
    let mut p = connected();
    let account = json!({"agent_id":"claude","profile_name":"NotSelected"});
    let frame = p.feature_request(request("account_usage.refresh", &account, None), "private-key").unwrap();
    let wire: Value = serde_json::from_slice(&frame).unwrap();
    assert_eq!(wire["account"], account);
    assert_eq!(wire["operation"], "account_usage.refresh");
    assert_eq!(wire["api_version"], 1);
    assert_eq!(wire["session_id"], "expected");
    let mut reply = packet(p.next, "accepted", "completed");
    reply["account"] = account.clone();
    let mut sample = account;
    sample["account_label"] = json!("Exact");
    sample["observed_at_unix_us"] = json!(1_800_000_000_000_000i64);
    sample["observations"] = json!({"five_hour_remaining_percent":"20.000000000000000001",
        "nearest_reset_credit_expires_at":1800001200.25,"reset_credit_expiry_unavailable":false,"unrelated":123});
    reply["observation"] = sample.clone();
    p.response(reply).unwrap();
    let result = p.snapshot.features.results.last().unwrap();
    let projected = serde_json::to_value(result.reply.as_ref().unwrap()).unwrap();
    assert_eq!(projected["observation"], account_usage::project(&sample).unwrap());
    assert_eq!(projected["observation"]["observations"]["nearest_reset_credit_expires_at"], 1800001200.25);
    assert_eq!(projected["observation"]["observations"]["reset_credit_expiry_unavailable"], false);
    assert!(projected["observation"]["observations"].get("unrelated").is_none());
    assert_eq!(p.snapshot.observation.as_ref().unwrap().selection.account, "a");
    sample["observations"]["reset_credit_expiry_unavailable"] = Value::Null;
    sample["observations"]["nearest_reset_credit_expires_at"] = Value::Null;
    let projected = account_usage::project(&sample).unwrap();
    assert_eq!(projected["observations"].get("reset_credit_expiry_unavailable"), Some(&Value::Null));
    assert_eq!(projected["observations"].get("nearest_reset_credit_expires_at"), Some(&Value::Null));
}

#[test]
fn capabilities_and_consume_receipts_preserve_independent_outcomes() {
    let mut p = connected();
    let claude = json!({"agent_id":"claude","profile_name":"Other"});
    let codex = json!({"agent_id":"codex","profile_name":"Other"});
    assert!(p.feature_request(request("account_usage.reset_credits.list", &claude, None), "key").is_err());
    let mut unsupported = capability();
    unsupported["refresh_providers"] = json!(["claude"]);
    p.snapshot.features.discover(&json!({"account_usage":unsupported}));
    assert!(p.feature_request(request("account_usage.refresh", &codex, None), "key").is_err());

    p.feature_request(request("account_usage.reset_credits.list", &codex, None), "key").unwrap();
    let mut list = packet(p.next, "accepted", "completed");
    list["account"] = codex.clone();
    list["reset_credits"] = json!({"available_reset_credits":2,"entries":[
        {"credit_id":"second","title":"Second","description":"","expires_at":null,"expiry_unavailable":true},
        {"credit_id":"first","title":"First","description":"Text","expires_at":1234.25,"expiry_unavailable":false}]});
    p.response(list.clone()).unwrap();
    let result = p.snapshot.features.results.last().unwrap();
    let projected = serde_json::to_value(result.reply.as_ref().unwrap()).unwrap();
    assert_eq!(projected["reset_credits"], list["reset_credits"]);

    let consume = request("account_usage.reset_credits.consume", &codex, Some("second"));
    let wire: Value = serde_json::from_slice(&p.feature_request(consume.clone(), "key").unwrap()).unwrap();
    assert_eq!(wire["credit_id"], "second");
    let mut result = packet(p.next, "accepted", "completed");
    result["account"] = codex;
    result["consume"] = json!({"sent":true,"status":"available","outcome":"alreadyRedeemed","outcome_unknown":false});
    result["post_refresh"] = json!({"status":"failure","code":"ACCOUNT_USAGE_READ_FAILED"});
    p.response(result.clone()).unwrap();
    let receipt = p.snapshot.features.results.last().unwrap();
    assert_eq!(receipt.state, "accepted");
    let projected = serde_json::to_value(receipt.reply.as_ref().unwrap()).unwrap();
    assert_eq!(projected["consume"]["outcome"], "alreadyRedeemed");
    assert!(projected["post_refresh"]["reset_credits"].is_null());
    assert_eq!(projected["post_refresh"]["code"], "ACCOUNT_USAGE_READ_FAILED");

    p.feature_request(consume, "key").unwrap();
    result["request_id"] = json!(p.next);
    result["account"]["profile_name"] = json!("other");
    p.response(result).unwrap();
    assert_eq!(p.snapshot.features.results.last().unwrap().state, "outcome-unknown");
    assert_eq!(p.snapshot.state, "ready");
}
