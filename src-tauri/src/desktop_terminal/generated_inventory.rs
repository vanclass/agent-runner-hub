//! Stage one revision before publishing the live catalog. Retained reads never replace it.
use super::*;
use std::collections::BTreeMap;

pub type Page = BTreeMap<String, String>;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryCapability {
    pub retained_work_page: bool,
}

impl InventoryCapability {
    pub fn read(value: &Value) -> Option<Self> {
        (value["version"] == 1 && value["operations"].as_array()
            .is_some_and(|ops| ops.iter().any(|op| op == "generated_images.inventory")))
            .then(|| Self { retained_work_page: value["retained_work_page"] == true })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub image: Metadata,
    pub execution_id: String,
    pub page: Option<Page>,
}

#[derive(Serialize)]
pub struct Collection {
    pub images: Vec<Row>,
    pub incomplete: Option<Failure>,
    pub revision: String,
}

pub struct Batch {
    collection: Collection,
    total: u64,
    next: Option<u64>,
}

pub(super) fn batch(offset: u64, page: Option<&Page>, cap: &Capability, packet: &Value, state: &str) -> Result<Reply> {
    let invalid = || Failure::failed("Invalid generated image inventory page");
    let partial = state == "rejected" && packet["code"].is_string();
    if packet["phase"] != "completed" || state != "accepted" && !partial
        || packet["offset"].as_u64() != Some(offset) {
        return Err(invalid());
    }
    let revision = packet["revision"].as_str().ok_or_else(invalid)?.to_owned();
    let total = packet["total_count"].as_u64().ok_or_else(invalid)?;
    let next = nullable_offset(packet.get("next_offset").ok_or_else(invalid)?)?;
    let values = packet["images"].as_array().ok_or_else(invalid)?;
    let end = offset.checked_add(values.len() as u64).ok_or_else(invalid)?;
    // A shrinking successor can return an empty page beyond its new end.
    if !values.is_empty() && end > total || end < total && end == offset
        || next != (end < total).then_some(end) {
        return Err(invalid());
    }
    let mut images = Vec::new();
    for value in values {
        let owner: Option<Page> = serde_json::from_value(value.get("page").ok_or_else(invalid)?.clone())
            .map_err(|_| invalid())?;
        let execution_id = value["execution_id"].as_str().ok_or_else(invalid)?.to_owned();
        let image = Metadata::read(value, cap)?;
        if page.is_some() && (owner.as_ref() != page || execution_id.is_empty() || image.source != "codex.imageGeneration") {
            return Err(invalid());
        }
        images.push(Row { image, page: owner, execution_id });
    }
    let incomplete = partial.then(|| Failure::collection(packet));
    Ok(Reply::Inventory(Batch { collection: Collection { images, incomplete, revision }, total, next }))
}

impl Images {
    pub(crate) fn invalidate_inventory(&self) {
        self.catalog.lock().unwrap().revision += 1;
    }

    pub fn inventory(&self, page: Option<Page>, mut send: impl FnMut(Request) -> Result<Reply>,
        alive: impl Fn() -> bool) -> Result<Collection> {
        if let Some(selector) = &page {
            let history = super::super::work::Request::History {
                reference_context_version: None,
                api_version: 1, page: selector.clone(), cursor: String::new(),
            };
            history.validate().map_err(|_| Failure::failed("Invalid image page selector"))?;
        }
        let _operation = self.operation.try_lock().map_err(|_| Failure::failed("Image retrieval is already loading"))?;
        'restart: loop {
            let generation = self.catalog.lock().unwrap().revision;
            let mut images = Vec::new();
            let mut ids = HashSet::new();
            let mut offset = 0;
            let mut identity = None;
            let mut incomplete = None;
            loop {
                if !alive() { return Err(Failure::unavailable()); }
                let request = Request::Inventory { offset, page: page.clone() };
                let Reply::Inventory(Batch { collection, total, next }) = send(request)? else {
                    return Err(Failure::failed("Unexpected image inventory response"));
                };
                if !alive() { return Err(Failure::unavailable()); }
                if page.is_none() && self.catalog.lock().unwrap().revision != generation { continue 'restart; }
                let revision = collection.revision;
                if let Some((previous, count)) = &identity {
                    if previous != &revision { continue 'restart; }
                    if *count != total { return Err(Failure::failed("Inconsistent image inventory size")); }
                } else {
                    identity = Some((revision.clone(), total));
                }
                incomplete = incomplete.or(collection.incomplete);
                for row in collection.images {
                    if ids.insert(row.image.image_id.clone()) { images.push(row); }
                }
                if let Some(cursor) = next {
                    offset = cursor;
                    continue;
                }
                if page.is_none() {
                    let mut catalog = self.catalog.lock().unwrap();
                    if catalog.revision != generation { continue 'restart; }
                    catalog.inventory = Some(Inventory {
                        images: images.iter().map(|row| row.image.clone()).collect(),
                        incomplete: incomplete.clone(),
                    });
                }
                return Ok(Collection { images, incomplete, revision });
            }
        }
    }
}
