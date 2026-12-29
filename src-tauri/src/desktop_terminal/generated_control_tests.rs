use super::*;
use std::sync::mpsc;
use super::super::generated_images::{self, Request};
fn capability() -> Value {
    json!({"version":1,"operations":["generated_images.list","generated_images.read"],"mime_types":["image/png"],
        "max_image_bytes":16777216,"max_chunk_bytes":32768,"page_size":32,"lifetime":"owning_control_connection","read_only":true})
}
fn capable() -> Protocol {
    let mut protocol = ready(); protocol.request(None, "private").unwrap();
    let mut value = packet(2, "accepted", "completed"); value["observation"] = observation();
    value["capabilities"] = json!({"generated_images":capability()}); protocol.response(value).unwrap(); protocol
}
#[test]
fn extension_discovery_requires_authenticated_completed_observe_and_preserves_legacy() {
    let mut legacy = ready(); assert!(!legacy.snapshot.generated_images_supported);
    let (send, _) = mpsc::channel(); assert!(legacy.image_request(Request::List { offset: 0 }, send, "private").is_err());
    legacy.request(None, "private").unwrap();
    let mut queued = packet(2, "accepted", "queued"); queued["capabilities"] = json!({"generated_images":capability()});
    legacy.response(queued).unwrap(); assert!(!legacy.snapshot.generated_images_supported);
    let mut crossed = packet(2, "accepted", "completed"); crossed["session_id"] = json!("foreign");
    crossed["observation"] = observation(); crossed["capabilities"] = json!({"generated_images":capability()});
    assert!(legacy.response(crossed).is_err()); assert!(!legacy.snapshot.generated_images_supported);
    assert!(capable().snapshot.generated_images_supported);
    let mut invalid = capability(); invalid["max_chunk_bytes"] = json!(65536);
    assert!(generated_images::Capability::read(&invalid).is_none());
}
#[test]
fn inventory_subscribes_before_seed_and_renews_lost_coverage() {
    let mut protocol = capable();
    protocol.request(None, "private").unwrap();
    let mut sample = observed(3, "idle");
    let source = json!({"kind":"runner","owner":"generated_images"});
    let topic = "generated_images.inventory_changed";
    sample["capabilities"] = json!({"generated_images":capability(),
        "generated_image_inventory":{"version":1,"operations":["generated_images.inventory"],"retained_work_page":true},
        "event_delivery":{"version":1,"event_types":{(topic):source,"generated_images.changed":source}}});
    protocol.response(sample.clone()).unwrap();
    assert!(protocol.snapshot.generated_image_inventory.unwrap().retained_work_page);
    let request = Request::Inventory { offset: 0, page: None };
    assert!(protocol.image_request(request.clone(), mpsc::channel().0, "private").is_err());
    let subscribe = next_retry(&mut protocol);
    assert_eq!(subscribe["event_types"], json!([topic]));
    protocol.response(subscription_accepted(&subscribe)).unwrap();
    let id = subscribe["request_id"].as_u64().unwrap();
    next_retry(&mut protocol);
    let mut baseline = ordered(protocol.next, id, 0, "idle");
    baseline["capabilities"] = sample["capabilities"].clone();
    protocol.response(baseline).unwrap();
    let (send, _receive) = mpsc::channel();
    protocol.image_request(request, send, "private").unwrap();
    let mut event = hello();
    event["subscription_id"] = json!(id);
    event["sequence"] = json!(1);
    event["source"] = source;
    event["event_type"] = json!(topic);
    event["payload"] = json!({"revision":"successor"});
    assert!(protocol.notification(event.clone()).unwrap().is_some());
    event["sequence"] = json!(3);
    assert!(protocol.notification(event).unwrap().is_none());
    assert!(protocol.snapshot.delivery_incomplete);
    assert_eq!(next_retry(&mut protocol)["event_types"], json!([topic]));
}

#[test]
fn retained_file_lookup_requires_completed_capability_and_sends_the_exact_selector() {
    let mut protocol = capable();
    assert!(protocol.snapshot.generated_image_files.is_none());
    protocol.request(None, "fixture-key").unwrap();
    let mut observed = packet(3, "accepted", "completed");
    observed["observation"] = observation();
    observed["capabilities"] = json!({"generated_images":capability(), "generated_image_files":{
        "version":1,"operations":["generated_images.locate"],"retained_work_page":true}});
    protocol.response(observed).unwrap();
    assert!(protocol.snapshot.generated_image_files.unwrap().retained_work_page);
    let retained = serde_json::from_value(json!({"executionId":"original-execution","page":{
        "run_mode":"direct-run","session_id":"original-session","direct_generation_id":"generation",
        "direct_turn_id":"turn"}})).unwrap();
    let (send, receive) = mpsc::channel();
    let request = Request::Locate { image_id: "a".repeat(32), expected: json!({}), retained: Some(retained) };
    let wire: Value = serde_json::from_slice(&protocol.image_request(request, send, "fixture-key").unwrap()).unwrap();
    assert_eq!(wire["operation"], "generated_images.locate");
    assert_eq!(wire["execution_id"], "original-execution");
    assert_eq!(wire["page"]["session_id"], "original-session");
    assert_eq!(wire["session_id"], "expected");
    let mut rejected = packet(4, "rejected", "completed");
    rejected["code"] = json!("GENERATED_IMAGE_FILE_CHANGED");
    protocol.response(rejected).unwrap();
    assert_eq!(receive.recv().unwrap().err().unwrap().code, Some("GENERATED_IMAGE_FILE_CHANGED"));
}

#[test]
fn image_results_are_correlated_and_never_mistaken_for_observations() {
    let mut a = capable(); let mut b = capable();
    b.session = "other".into();
    let (send, receive) = mpsc::channel();
    let wire: Value = serde_json::from_slice(&a.image_request(Request::List { offset: 0 }, send, "secret").unwrap()).unwrap();
    assert_eq!(wire["request_id"], 3); assert_eq!(wire["operation"], "generated_images.list");
    assert_eq!(wire["session_id"], "expected"); assert_eq!(wire["key"], "secret");
    let mut completed = packet(3, "accepted", "completed");
    completed["images"] = json!([]); completed["total_count"] = json!(0); completed["offset"] = json!(0); completed["next_offset"] = Value::Null;
    assert!(b.response(completed.clone()).is_err()); assert!(receive.try_recv().is_err());
    a.response(packet(3, "accepted", "queued")).unwrap(); assert!(receive.try_recv().is_err());
    a.response(completed.clone()).unwrap(); assert!(matches!(receive.recv().unwrap().unwrap(), generated_images::Reply::Page { total: 0, .. }));
    assert_eq!(a.snapshot.observation_serial, 2); assert!(a.response(completed).is_err());
    let image = serde_json::from_value(json!({"image_id":"a".repeat(32),"source_sequence":1,"output_index":0,
        "source":"codex.imageGeneration","mime_type":"image/png","byte_length":100,
        "sha256":"0".repeat(64),"width":2,"height":1})).unwrap();
    let (send, receive) = mpsc::channel();
    a.image_request(Request::Read { image, offset: 17, length: 17 }, send, "secret").unwrap();
    a.disconnect("Fixture exit during retrieval"); assert_eq!(receive.recv().unwrap().err().unwrap().state, "unavailable");
    assert!(!a.snapshot.generated_images_supported); assert!(b.snapshot.generated_images_supported);
    let public = serde_json::to_string(&a.public_snapshot()).unwrap();
    for private in ["secret", "image_id", "data_base64", "max_chunk_bytes", "connection_id"] { assert!(!public.contains(private)); }
}

#[test]
fn rejected_collection_keeps_its_warning_and_only_negotiated_read_lengths_reach_wire() {
    let mut protocol = capable(); let (send, receive) = mpsc::channel();
    protocol.image_request(Request::List { offset:0 }, send, "secret").unwrap();
    let mut rejected = packet(3, "rejected", "completed");
    rejected.as_object_mut().unwrap().extend(json!({"code":"GENERATED_IMAGE_RESOLVER_UNAVAILABLE",
        "images":[],"offset":0,"total_count":0,"next_offset":null}).as_object().unwrap().clone());
    protocol.response(rejected).unwrap();
    let generated_images::Reply::Page { incomplete, .. } = receive.recv().unwrap().unwrap() else { panic!() };
    assert!(incomplete.unwrap().detail.contains("GENERATED_IMAGE_RESOLVER_UNAVAILABLE"));
    let image = serde_json::from_value(json!({"image_id":"a".repeat(32),"source_sequence":1,"output_index":0,
        "source":"codex.imageGeneration","mime_type":"image/png","byte_length":100000,
        "sha256":"0".repeat(64),"width":2,"height":1})).unwrap();
    let (send, _) = mpsc::channel();
    let bytes = protocol.image_request(Request::Read { image, offset:0, length:100000 }, send, "secret").unwrap();
    let wire: Value = serde_json::from_slice(&bytes).unwrap(); assert_eq!(wire["length"], 32768);
}
