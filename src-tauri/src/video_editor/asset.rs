use http_range::HttpRange;
use std::{fs::File, io::{self, Read, Seek, SeekFrom}, path::Path};
use tauri::http::{header, Method, Request, Response, StatusCode};

// Match Tauri's built-in single-range response limit and keep every read bounded.
const CHUNK_BYTES: u64 = 1000 * 1024;
pub const EXTENSIONS: &[&str] = &["mp4", "m4v", "mov", "mkv", "webm"];

pub struct PlaybackAsset {
    pub key: String,
    mime: &'static str,
    file: File,
}

impl PlaybackAsset {
    pub fn open(path: &Path, revision: u64) -> io::Result<Self> {
        let extension = path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_ascii_lowercase();
        let mime = match extension.as_str() {
            "mp4" | "m4v" => "video/mp4",
            "mov" => "video/quicktime",
            "mkv" => "video/x-matroska",
            "webm" => "video/webm",
            _ => return Err(io::Error::new(io::ErrorKind::InvalidInput, "Unsupported video file extension")),
        };
        let file = File::open(path)?;
        if !file.metadata()?.is_file() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Select a regular video file"));
        }
        Ok(Self { key: format!("video-{revision}.{extension}"), mime, file })
    }

    pub fn read(&mut self, request: &Request<Vec<u8>>) -> io::Result<Response<Vec<u8>>> {
        let len = self.file.metadata()?.len();
        let response = Response::builder()
            .header(header::CONTENT_TYPE, self.mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Content-Range");
        if request.method() == Method::HEAD {
            return Ok(response.header(header::CONTENT_LENGTH, len).body(Vec::new()).unwrap());
        }
        if request.method() != Method::GET {
            return Ok(empty(StatusCode::METHOD_NOT_ALLOWED));
        }
        let range = request.headers().get(header::RANGE).and_then(|value| value.to_str().ok());
        let (start, count, partial) = match range {
            Some(range) => match HttpRange::parse(range, len).as_deref() {
                Ok([range]) if range.length > 0 => (range.start, range.length.min(CHUNK_BYTES), true),
                _ => return Ok(response.status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{len}")).body(Vec::new()).unwrap()),
            },
            None if len <= CHUNK_BYTES => (0, len, false),
            None => return Ok(empty(StatusCode::BAD_REQUEST)),
        };
        self.file.seek(SeekFrom::Start(start))?;
        let mut bytes = vec![0; count as usize];
        self.file.read_exact(&mut bytes)?;
        let response = if partial {
            response.status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {start}-{}/{len}", start + count - 1))
        } else {
            response
        };
        Ok(response.header(header::CONTENT_LENGTH, count).body(bytes).unwrap())
    }
}

pub fn empty(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(status).header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").body(Vec::new()).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_bounded_ranges_and_reports_invalid_offsets() {
        let owner = tempfile::tempdir().unwrap();
        let path = owner.path().join("video.mp4");
        File::create(&path).unwrap().set_len(CHUNK_BYTES * 2).unwrap();
        let mut asset = PlaybackAsset::open(&path, 1).unwrap();
        let request = Request::builder().header(header::RANGE, "bytes=16-").body(Vec::new()).unwrap();
        let response = asset.read(&request).unwrap();
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.body().len() as u64, CHUNK_BYTES);
        assert_eq!(response.headers()[header::CONTENT_RANGE],
            format!("bytes 16-{}/{}", CHUNK_BYTES + 15, CHUNK_BYTES * 2));
        let request = Request::builder().header(header::RANGE, "bytes=999999999-").body(Vec::new()).unwrap();
        assert_eq!(asset.read(&request).unwrap().status(), StatusCode::RANGE_NOT_SATISFIABLE);
    }
}
