use super::*;
use std::io::Cursor;

#[test]
fn inventory_restarts_short_pages_and_publishes_only_a_complete_revision() {
    let images = Images::default();
    let (image, bytes) = fixture();
    let mut offsets = Vec::new();
    let result = images.inventory(None, |request| {
        let Request::Inventory { offset, page: None } = request else { panic!() };
        assert!(request.fields().get("page").is_none());
        offsets.push(offset);
        if offsets.len() == 3 { images.invalidate_inventory(); }
        let revision = if offsets.len() == 1 { "old" } else { "new" };
        let mut row = wire(&image);
        row["image_id"] = json!(format!("{offset:032x}"));
        row["execution_id"] = json!("");
        row["page"] = Value::Null;
        let packet = json!({"phase":"completed", "offset":offset, "revision":revision,
            "total_count":130, "next_offset":(offset < 129).then_some(offset + 1),
            "images":[row], "code":"GENERATED_IMAGE_SOURCE_UNVERIFIED"});
        response(&request, &cap(), &packet, "rejected")
    }, || true).unwrap();
    assert_eq!(&offsets[..4], &[0, 1, 0, 0]);
    assert_eq!(result.images.len(), 130);
    let page = std::collections::BTreeMap::from([
        ("run_mode".into(), "issue-run".into()), ("issue_run_id".into(), "issue".into()),
    ]);
    let retained = images.inventory(Some(page.clone()), |request| {
        assert_eq!(request.fields()["page"], json!(page));
        let mut row = wire(&image);
        row["page"] = json!(page);
        row["execution_id"] = json!("exec");
        response(&request, &cap(), &json!({"phase":"completed","revision":"history",
            "offset":0,"next_offset":null,"total_count":1,"images":[row]}), "accepted")
    }, || true).unwrap();
    assert_eq!(retained.images[0].execution_id, "exec");
    assert!(images.inventory(None, |request|
        response(&request, &cap(), &json!({"phase":"completed","code":"UNAVAILABLE"}), "rejected"),
        || true).is_err());
    let last = format!("{:032x}", 129);
    let verified = images.read(&last, |request| {
        let Request::Read { image, offset, .. } = request else { panic!() };
        let packet = chunk(&image, &bytes, offset, 17);
        response(&Request::Read { image, offset, length: 17 }, &cap(), &packet, "accepted")
    }, || true).unwrap();
    assert_eq!(verified.bytes, bytes);
    assert!(result.incomplete.is_some());
}

#[test]
fn file_acquisition_uses_original_bytes_once_and_rejects_changed_or_missing_files() {
    let dir = tempfile::tempdir().unwrap();
    let mut capability = cap();
    capability.mime_types.push("image/gif".into());
    for ((image, bytes), name) in [(fixture(), "saved.png"), (gif_fixture(), "materialized.image")] {
        let path = dir.path().join(name);
        std::fs::write(&path, &bytes).unwrap();
        let images = Images::default();
        catalog(&images, &image);
        let mut packet = wire(&image);
        packet["phase"] = json!("completed");
        packet["local_path"] = json!(path);
        packet["binding"] = json!({"session_id":"owner","execution_id":"","item_id":"item",
            "thread_id":"thread","turn_id":"turn","app_server_instance_id":"instance","launch_generation":1});
        let mut attempts = 0;
        let mut acquire = || images.acquire(&image.image_id, Some(FileCapability { retained_work_page: true }), None,
            |request| {
                assert!(matches!(request, Request::Locate { .. }));
                attempts += 1;
                locate_response(&request, &capability, &packet, "accepted", "owner")
            }, || true);
        let live = acquire().unwrap();
        assert_eq!(live.bytes, bytes);
        assert_eq!(live.original_path.as_deref(), path.to_str());
        let tauri::ipc::InvokeResponseBody::Raw(raw) = live.into_response(Some(json!(image)), true).unwrap()
            else { panic!() };
        assert_eq!(&raw[..bytes.len()], bytes);
        assert_eq!(raw[bytes.len()], 0);
        assert_eq!(&raw[bytes.len()+1..], path.to_str().unwrap().as_bytes());
        let mut retained_packet = packet.clone();
        retained_packet["binding"]["execution_id"] = json!("execution");
        let selector = RetainedSelector { execution_id: "execution".into(), page: [
            ("run_mode", "direct-run"), ("session_id", "owner"), ("direct_generation_id", "generation"),
            ("direct_turn_id", "turn"),
        ].into_iter().map(|(key, value)| (key.into(), value.into())).collect() };
        let replacement = Images::default();
        let restore = |retained| replacement.acquire(&image.image_id, Some(FileCapability { retained_work_page: true }),
            Some((retained, json!(image))), |request| {
                assert!(matches!(request, Request::Locate { .. }));
                locate_response(&request, &capability, &retained_packet, "accepted", "fresh-session")
            }, || true);
        let restored = restore(selector.clone()).unwrap();
        assert_eq!(restored.bytes, bytes);
        assert_eq!(json!(restored)["originalPath"], json!(path));
        let original = |selector| Original { id: "pty".into(), expected: json!(image), retained: Some(selector) };
        let lookup = |request| locate_response(&request, &capability, &retained_packet, "accepted", "fresh-session");
        assert_eq!(original(selector.clone()).confirm(path.to_str().unwrap(), lookup).unwrap(), image);
        assert!(original(selector.clone()).confirm("wrong", lookup).is_err());
        assert!(restore(RetainedSelector { execution_id: "foreign-execution".into(), ..selector }).is_err());
        let mut modified = bytes.clone();
        modified[0] ^= 1;
        std::fs::write(&path, modified).unwrap();
        assert_eq!(acquire().err().unwrap().code, Some("GENERATED_IMAGE_FILE_CHANGED"));
        std::fs::remove_file(&path).unwrap();
        assert_eq!(acquire().err().unwrap().code, Some("GENERATED_IMAGE_FILE_MISSING"));
        assert_eq!(attempts, 3);
    }
}
fn gif_fixture() -> (Metadata, Vec<u8>) {
    // Hand-authored GIF89a: two full 2x1 red/blue frames, 200ms each, infinite loop.
    let bytes = STANDARD.decode("R0lGODlhAgABAIAAAP8AAAAA/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgABAAACAgQKACH5BAAUAAAALAAAAAACAAEAAAICTAoAOw==").unwrap();
    let (mut image, _) = fixture();
    image.mime_type = "image/gif".into();
    image.byte_length = bytes.len() as u64;
    image.sha256 = format!("{:x}", Sha256::digest(&bytes));
    (image, bytes)
}
#[test]
fn unavailable_location_can_use_verified_live_chunks_but_never_retained_chunks() {
    let (image, bytes) = fixture();
    let images = Images::default();
    catalog(&images, &image);
    let files = Some(FileCapability { retained_work_page: true });
    let mut operations = Vec::new();
    let mut reply = |request: Request| {
        operations.push(request.fields()["operation"].as_str().unwrap().to_owned());
        match request {
            Request::Locate { .. } => Ok(Reply::FileUnavailable),
            Request::Read { .. } => Ok(Reply::Chunk { bytes: bytes.clone(), next: None }),
            _ => panic!("Unexpected inventory request"),
        }
    };
    let live = images.acquire(&image.image_id, files, None, &mut reply, || true).unwrap();
    assert_eq!(live.bytes, bytes);
    let selector = serde_json::from_value(json!({"executionId":"exec","page":{
        "run_mode":"issue-run","issue_run_id":"issue"}})).unwrap();
    let unavailable = images.acquire(&image.image_id, files, Some((selector, json!(image))), reply, || true);
    assert_eq!(unavailable.err().unwrap().code, Some("GENERATED_IMAGE_FILE_UNAVAILABLE"));
    assert_eq!(operations, ["generated_images.locate", "generated_images.read", "generated_images.locate"]);
}

#[test]
fn capability_shapes_and_advertised_metadata_are_exact() {
    let old = cap();
    let mut value = json!({"version":1,"operations":old.operations,"mime_types":["image/png","image/gif"],
        "max_image_bytes":MAX_BYTES,"max_chunk_bytes":17,"page_size":2,"lifetime":"owning_control_connection","read_only":true});
    let new = Capability::read(&value).unwrap();
    let (gif, _) = gif_fixture();
    assert!(Metadata::read(&wire(&gif), &old).is_err());
    assert_eq!(Metadata::read(&wire(&gif), &new).unwrap(), gif);
    for mime in [json!([]), json!(["image/gif"]), json!(["image/gif","image/png"]),
        json!(["image/png","image/png"]), json!(["image/png","image/webp"]), json!(["image/png",null]), json!("image/png")] {
        value["mime_types"] = mime; assert!(Capability::read(&value).is_none());
    }
}
#[test]
fn complete_gif_preserves_frames_bytes_and_owned_resource_cleanup() {
    let (image, bytes) = gif_fixture();
    verify(&image, &bytes).unwrap();
    let mut options = gif::DecodeOptions::new(); options.set_color_output(gif::ColorOutput::Indexed);
    let mut decoder = options.read_info(Cursor::new(&bytes)).unwrap();
    let mut frames = Vec::new();
    while let Some(frame) = decoder.read_next_frame().unwrap() { frames.push(frame.buffer.to_vec()); }
    assert_eq!(frames, [vec![0,0], vec![1,1]]);
    let images = Images::default(); catalog(&images, &image);
    let result = images.read(&image.image_id, |request| {
        let Request::Read { offset, .. } = request else { panic!() };
        let mut capability = cap(); capability.mime_types.push("image/gif".into());
        response(&Request::Read { image: image.clone(), offset, length: 17 },
            &capability, &chunk(&image, &bytes, offset, 17), "accepted")
    }, || true).unwrap();
    assert_eq!(result.bytes, bytes); assert_eq!(result.image, image);
    images.clear(); assert!(images.read(&image.image_id, |_| panic!(), || true).is_err());
}
fn cap() -> Capability {
    Capability::read(&json!({"version":1,"operations":["generated_images.list","generated_images.read"],
        "mime_types":["image/png"],"max_image_bytes":MAX_BYTES,"max_chunk_bytes":17,"page_size":2,
        "lifetime":"owning_control_connection","read_only":true})).unwrap()
}
#[test]
fn pushed_inventory_supersedes_a_list_and_enables_verified_read() {
    let (image, bytes) = fixture();
    let images = Images::default();
    let pushed = json!({"status":"rejected","code":"GENERATED_IMAGE_RESOLVER_UNAVAILABLE",
        "total_count":1,"images":[wire(&image)]});
    let result = images.list(|_| {
        images.publish(event_inventory(&pushed, &cap()).unwrap());
        Ok(Reply::Page { images: vec![], total: 0, next: None, incomplete: None })
    }, || true).unwrap();
    assert_eq!(result.images, [image.clone()]);
    assert!(result.incomplete.unwrap().detail.contains("GENERATED_IMAGE_RESOLVER_UNAVAILABLE"));
    let verified = images.read(&image.image_id, |_| Ok(Reply::Chunk { bytes: bytes.clone(), next: None }),
        || true).unwrap();
    assert_eq!(verified.bytes, bytes);
    let mut duplicate = pushed;
    duplicate["images"] = json!([wire(&image), wire(&image)]);
    duplicate["total_count"] = json!(2);
    assert!(event_inventory(&duplicate, &cap()).is_none());
}
#[test]
fn malformed_gif_structure_and_metadata_fail_even_with_matching_transport_hash() {
    let (image, bytes) = gif_fixture();
    for index in 0..bytes.len() {
        let truncated = &bytes[..index]; let mut item = image.clone();
        item.byte_length = truncated.len() as u64; item.sha256 = format!("{:x}", Sha256::digest(truncated));
        assert!(verify(&item, truncated).is_err(), "truncation at {index}");
    }
    for (offset, value) in [(6, 3), (6, 255), (7, 255), (8, 0), (48, 3), (74, 255), (78, 0x94)] {
        let mut corrupt = bytes.clone(); corrupt[offset] = value;
        let mut item = image.clone(); item.sha256 = format!("{:x}", Sha256::digest(&corrupt));
        assert!(verify(&item, &corrupt).is_err(), "corruption at {offset}");
    }
    let mut trailing = bytes.clone(); trailing.push(0);
    let mut item = image.clone(); item.byte_length += 1; item.sha256 = format!("{:x}", Sha256::digest(&trailing));
    assert!(verify(&item, &trailing).is_err());
    for (field, value) in [("width", json!(3)), ("height", json!(0)), ("mime_type", json!("image/webp")),
        ("byte_length", json!(MAX_BYTES+1)), ("source_sequence", json!(0)), ("output_index", json!(1))] {
        let mut packet = wire(&image); packet[field] = value;
        let mut supported = cap(); supported.mime_types.push("image/gif".into());
        let parsed = Metadata::read(&packet, &supported);
        assert!(parsed.is_err() || verify(&parsed.unwrap(), &bytes).is_err());
    }
}
#[test]
fn gif_lzw_termination_palette_and_excess_pixels_are_verified() {
    let (image, bytes) = gif_fixture();
    for raster in [[0x04, 0x00], [0x04, 0x50], [0x94, 0x0a], [0x44, 0x01]] {
        let mut corrupt = bytes.clone(); corrupt[58..60].copy_from_slice(&raster);
        let mut item = image.clone(); item.sha256 = format!("{:x}", Sha256::digest(&corrupt));
        assert!(verify(&item, &corrupt).is_err(), "raster {raster:?}");
    }
    let mut split = bytes.clone(); split.splice(57..60, [1, 0x04, 1, 0x0a]);
    let mut item = image.clone(); item.byte_length = split.len() as u64;
    item.sha256 = format!("{:x}", Sha256::digest(&split)); verify(&item, &split).unwrap();
    let mut huge = bytes.clone(); huge[6..10].copy_from_slice(&[255;4]);
    item = image.clone(); item.width = 65535; item.height = 65535;
    item.sha256 = format!("{:x}", Sha256::digest(&huge)); assert!(verify(&item, &huge).is_err());
    item = image.clone(); item.sha256 = "0".repeat(64); assert!(verify(&item, &bytes).is_err());
    item = image.clone(); item.byte_length += 1; assert!(verify(&item, &bytes).is_err());
    item = image.clone(); item.mime_type = "image/png".into(); assert!(verify(&item, &bytes).is_err());
    let (mut png, png_bytes) = fixture(); png.mime_type = "image/gif".into();
    assert!(verify(&png, &png_bytes).is_err());
}
#[test]
fn gif_chunks_retain_identity_boundaries_and_session_lifetime() {
    let (image, bytes) = gif_fixture(); let mut supported = cap();
    supported.mime_types.push("image/gif".into());
    let request = Request::Read { image: image.clone(), offset: 0, length: 17 };
    for (field, value) in [("mime_type", json!("image/png")), ("source_sequence", json!(2)),
        ("output_index", json!(1)), ("byte_length", json!(84)), ("offset", json!(1)),
        ("next_offset", json!(18)), ("data_base64", json!(STANDARD.encode(&bytes[..16])))] {
        let mut packet = chunk(&image, &bytes, 0, 17); packet[field] = value;
        assert!(response(&request, &supported, &packet, "accepted").is_err(), "{field}");
    }
    let a = Images::default(); let b = Images::default(); catalog(&a, &image);
    assert!(b.read(&image.image_id, |_| panic!("foreign catalog"), || true).is_err());
    let alive = std::cell::Cell::new(true);
    assert!(a.read(&image.image_id, |_| { alive.set(false);
        Ok(Reply::Chunk { bytes: bytes.clone(), next: None }) }, || alive.get()).is_err());
}
fn fixture() -> (Metadata, Vec<u8>) {
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, 2, 1);
        encoder.set_color(png::ColorType::Rgb); encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header().unwrap().write_image_data(&[255, 0, 0, 0, 255, 0]).unwrap();
    }
    let image = Metadata { image_id: "a".repeat(32), source_sequence: 1, output_index: 0,
        source: "codex.imageGeneration".into(), mime_type: "image/png".into(), byte_length: bytes.len() as u64,
        sha256: format!("{:x}", Sha256::digest(&bytes)), width: 2, height: 1 };
    (image, bytes)
}
fn wire(image: &Metadata) -> Value {
    json!({"image_id":image.image_id,"source_sequence":image.source_sequence,"output_index":image.output_index,
        "source":image.source,"mime_type":image.mime_type,"byte_length":image.byte_length,"sha256":image.sha256,
        "width":image.width,"height":image.height})
}
fn chunk(image: &Metadata, bytes: &[u8], offset: u64, length: u64) -> Value {
    let end = (offset + length).min(bytes.len() as u64);
    let mut packet = wire(image);
    packet["phase"] = json!("completed"); packet["offset"] = json!(offset);
    packet["data_base64"] = json!(STANDARD.encode(&bytes[offset as usize..end as usize]));
    packet["next_offset"] = json!((end < bytes.len() as u64).then_some(end));
    packet
}
fn catalog(images: &Images, image: &Metadata) {
    images.list(|_| Ok(Reply::Page { images: vec![image.clone()], total: 1, next: None, incomplete: None }), || true).unwrap();
}
#[test]
fn mixed_sources_share_list_event_and_verified_reads() {
    let (codex, bytes) = fixture();
    let mockup = Metadata { image_id: "b".repeat(32), source: "design-run.mockup".into(), ..codex.clone() };
    let packet = json!({"status":"accepted","phase":"completed","offset":0,"next_offset":null,
        "total_count":2,"images":[wire(&codex),wire(&mockup)]});
    let images = Images::default();
    let listed = images.list(|request| response(&request, &cap(), &packet, "accepted"), || true).unwrap();
    assert!(listed.incomplete.is_none());
    assert_eq!(listed.images, [codex, mockup.clone()]);
    let pushed = event_inventory(&packet, &cap()).unwrap();
    assert_eq!(pushed.images, listed.images);
    images.publish(pushed);
    let verified = images.read(&mockup.image_id, |request| {
        let Request::Read { image, offset, .. } = request else { panic!() };
        let packet = chunk(&image, &bytes, offset, 17);
        response(&Request::Read { image, offset, length: 17 }, &cap(), &packet, "accepted")
    }, || true).unwrap();
    assert_eq!(verified.image, mockup);
    assert_eq!(verified.bytes, bytes);
}

#[test]
fn mockup_source_format_identity_and_digest_are_enforced() {
    let (mut image, bytes) = fixture();
    image.source = "design-run.mockup".into();
    let request = Request::Read { image: image.clone(), offset: 0, length: 17 };
    let mut packet = chunk(&image, &bytes, 0, 17);
    packet["source"] = json!("codex.imageGeneration");
    assert!(response(&request, &cap(), &packet, "accepted").is_err());
    packet["source"] = json!("other");
    assert_eq!(Metadata::read(&packet, &cap()).unwrap_err().detail, "Unsupported generated image source");
    assert!(response(&request, &cap(), &packet, "accepted").is_err());
    assert!(event_inventory(&json!({"status":"accepted","total_count":1,"images":[packet]}), &cap()).is_none());
    let mut advertised = cap();
    advertised.mime_types.push("image/gif".into());
    let mut gif = wire(&gif_fixture().0);
    gif["source"] = json!("design-run.mockup");
    assert!(Metadata::read(&gif, &advertised).is_err());
    image.sha256 = "0".repeat(64);
    assert!(verify(&image, &bytes).unwrap_err().detail.contains("SHA-256"));
    image.width = 0;
    assert!(Metadata::read(&wire(&image), &cap()).is_err());
}

#[test]
fn complete_ordered_chunks_produce_verified_png_only_after_sha_and_decode() {
    let images = Images::default(); let (image, bytes) = fixture(); catalog(&images, &image);
    let mut offsets = Vec::new();
    let verified = images.read(&image.image_id, |request| {
        let Request::Read { image, offset, .. } = request else { panic!() };
        offsets.push(offset);
        response(&Request::Read { image: image.clone(), offset, length: 17 }, &cap(), &chunk(&image, &bytes, offset, 17), "accepted")
    }, || true).unwrap();
    assert_eq!(verified.bytes, bytes); assert_eq!(offsets, (0..bytes.len() as u64).step_by(17).collect::<Vec<_>>());
    assert_eq!(verified.image, image);
}
#[test]
fn malformed_changed_missing_oversized_and_unsupported_chunks_are_rejected() {
    let (image, bytes) = fixture();
    let request = Request::Read { image: image.clone(), offset: 0, length: 17 };
    for (field, value) in [("image_id", json!("b".repeat(32))), ("offset", json!(1)),
        ("sha256", json!("0".repeat(64))), ("width", json!(3)), ("source_sequence", json!(2)),
        ("next_offset", Value::Null), ("data_base64", json!("!invalid!")),
        ("byte_length", json!(MAX_BYTES + 1)), ("mime_type", json!("image/jpeg")),
        ("data_base64", json!(STANDARD.encode(vec![1; 18])))] {
        let mut packet = chunk(&image, &bytes, 0, 17); packet[field] = value;
        assert!(response(&request, &cap(), &packet, "accepted").is_err(), "{field}");
    }
    let mut packet = chunk(&image, &bytes, 0, 17); packet.as_object_mut().unwrap().remove("next_offset");
    assert!(response(&request, &cap(), &packet, "accepted").is_err());
    assert_eq!(response(&request, &cap(), &json!({"code":"GENERATED_IMAGE_UNAVAILABLE"}), "rejected").err().unwrap().state, "unavailable");
}
#[test]
fn discovery_preserves_source_order_and_rejects_invalid_pagination() {
    let images = Images::default(); let (first, _) = fixture();
    let mut second = first.clone(); second.image_id = "b".repeat(32); second.source_sequence = 5;
    let mut third = first.clone(); third.image_id = "c".repeat(32); third.source_sequence = 2;
    let expected = vec![first, second, third];
    let actual = images.list(|request| {
        let Request::List { offset } = request else { panic!() };
        let packet = json!({"phase":"completed","offset":offset,"total_count":3,
            "images":expected.iter().skip(offset as usize).take(2).map(wire).collect::<Vec<_>>(),
            "next_offset":if offset == 0 {Some(2)} else {None}});
        response(&Request::List { offset }, &cap(), &packet, "accepted")
    }, || true).unwrap();
    assert_eq!(actual.images, expected);
    assert!(actual.incomplete.is_none());
    for field in ["offset", "next_offset", "total_count"] {
        let mut packet = json!({"phase":"completed","offset":0,"total_count":3,"images":[wire(&expected[0]),wire(&expected[1])],"next_offset":2});
        packet[field] = json!(999);
        assert!(response(&Request::List { offset: 0 }, &cap(), &packet, "accepted").is_err());
    }
    assert!(images.list(|_| Ok(Reply::Page { images: vec![expected[0].clone(), expected[0].clone()], total: 2, next: None, incomplete: None }), || true).is_err());
}
#[test]
fn final_length_hash_png_and_session_lifetime_gate_publication() {
    let (image, bytes) = fixture();
    for corrupt in [bytes[..bytes.len() - 1].to_vec(), vec![0; bytes.len()]] { assert!(verify(&image, &corrupt).is_err()); }
    let mut wrong = image.clone(); wrong.sha256 = "0".repeat(64); assert!(verify(&wrong, &bytes).is_err());
    let mut trailing = bytes.clone(); trailing.push(0); wrong = image.clone();
    wrong.byte_length = trailing.len() as u64; wrong.sha256 = format!("{:x}", Sha256::digest(&trailing));
    assert!(verify(&wrong, &trailing).is_err());
    let a = Images::default(); let b = Images::default(); catalog(&a, &image);
    assert!(b.read(&image.image_id, |_| panic!("foreign image read"), || true).is_err());
    let alive = std::cell::Cell::new(true);
    assert!(a.read(&image.image_id, |_| { alive.set(false); Ok(Reply::Chunk { bytes: bytes.clone(), next: None }) }, || alive.get()).is_err());
    assert!(a.read(&image.image_id, |_| Ok(Reply::Chunk { bytes: bytes[..17].to_vec(), next: None }), || true).is_err());
    a.clear(); assert!(a.read(&image.image_id, |_| panic!(), || true).is_err());
    catalog(&b, &image); a.clear(); assert_eq!(b.catalog.lock().unwrap().inventory.as_ref().unwrap().images.len(), 1);
}

#[test]
fn rejected_partial_inventories_retain_verified_images_and_safe_actionable_failures() {
    let (image, bytes) = fixture();
    for code in ["GENERATED_IMAGE_RESOLVER_UNAVAILABLE", "GENERATED_IMAGE_CONTRACT_INVALID",
        "GENERATED_IMAGE_CAPACITY_EXCEEDED", "GENERATED_IMAGE_SOURCE_UNVERIFIED", "GENERATED_IMAGE_UNAVAILABLE"] {
        let images = Images::default();
        let inventory = images.list(|request| response(&request, &cap(), &json!({"phase":"completed",
            "code":code,"remedy":"PRIVATE PAYLOAD", "offset":0,"next_offset":null,"total_count":1,"images":[wire(&image)]}), "rejected"), || true).unwrap();
        assert_eq!(inventory.images, [image.clone()]);
        let warning = inventory.incomplete.unwrap();
        assert_eq!(warning.state, "incomplete");
        assert!(warning.detail.contains(code));
        assert!(!warning.detail.contains("PRIVATE"));
        assert_eq!(images.read(&image.image_id, |_| Ok(Reply::Chunk { bytes: bytes.clone(), next: None }), || true).unwrap().bytes, bytes);
    }
}

#[test]
fn malformed_independent_metadata_does_not_hide_valid_images_but_pagination_stays_strict() {
    let (image, _) = fixture(); let images = Images::default();
    let mut packet = json!({"phase":"completed","offset":0,"next_offset":null,"total_count":2,
        "images":[wire(&image),{"fileId":"opaque-private"}]});
    let inventory = images.list(|request| response(&request, &cap(), &packet, "accepted"), || true).unwrap();
    assert_eq!(inventory.images, [image.clone()]); assert!(inventory.incomplete.is_some());
    packet["next_offset"] = json!(1);
    assert!(response(&Request::List { offset:0 }, &cap(), &packet, "rejected").is_err());
    assert!(images.list(|_| panic!("expired session must not send"), || false).is_err());
    assert!(images.catalog.lock().unwrap().inventory.is_none());
}

#[test]
fn live_list_failure_preserves_catalog_but_replacement_fences_a_read() {
    let (image, bytes) = fixture();
    let images = Images::default();
    catalog(&images, &image);
    assert!(images.list(|_| Err(Failure::unavailable()), || true).is_err());
    let chunk = || Ok(Reply::Chunk { bytes: bytes.clone(), next: None });
    assert_eq!(images.read(&image.image_id, |_| chunk(), || true).unwrap().bytes, bytes);
    let mut replacement = image.clone();
    replacement.source_sequence += 1;
    assert!(images.read(&image.image_id, |_| {
        images.publish(Inventory { images: vec![replacement.clone()], incomplete: None });
        chunk()
    }, || true).is_err());
}

#[test]
fn binary_response_requires_the_verified_identity_and_keeps_id_only_delivery() {
    use tauri::ipc::InvokeResponseBody;
    let (image, bytes) = fixture();
    let verified = || Verified { image: image.clone(), bytes: bytes.clone(), original_path: None };
    let inventory = json!(Inventory { images: vec![image.clone()], incomplete: None });
    let expected = inventory["images"][0].clone();
    assert_eq!(expected["imageId"], image.image_id);
    let mut changed = expected.clone();
    changed["sourceSequence"] = json!(image.source_sequence + 1);
    assert!(verified().into_response(Some(changed), false).is_err());
    assert!(verified().into_response(Some(wire(&image)), false).is_err());
    let InvokeResponseBody::Raw(raw) = verified().into_response(Some(expected), false).unwrap() else { panic!() };
    assert_eq!(raw, bytes);
    let InvokeResponseBody::Json(data) = verified().into_response(None, false).unwrap() else { panic!() };
    assert_eq!(serde_json::from_str::<Value>(&data).unwrap(), json!(verified()));
}

#[test]
fn revoked_inventory_stops_before_the_next_chunk() {
    let (image, bytes) = fixture();
    let images = Images::default();
    catalog(&images, &image);
    let mut calls = 0;
    assert!(images.read(&image.image_id, |_| {
        calls += 1;
        assert_eq!(calls, 1);
        images.clear();
        Ok(Reply::Chunk { bytes: bytes[..17].to_vec(), next: Some(17) })
    }, || true).is_err());
    assert_eq!(calls, 1);
}

#[test]
fn corrupt_png_is_rejected_even_when_transport_digest_matches() {
    let (mut image, mut bytes) = fixture();
    bytes[29] ^= 1; // IHDR checksum, independently of transport SHA-256.
    image.sha256 = format!("{:x}", Sha256::digest(&bytes));
    assert!(verify(&image, &bytes).is_err());
}
