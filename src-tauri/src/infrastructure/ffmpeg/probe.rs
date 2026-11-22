use super::codecs::{
    binary_fingerprint, is_audio_codec_compatible_with_container,
    is_video_codec_compatible_with_container, BinaryFingerprint,
};
use crate::infrastructure::platform::new_hidden_command;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{OnceLock, RwLock};

const MAX_PROBE_CACHE_ENTRIES: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProbedStream {
    pub index: usize,
    pub codec_type: String,
    pub codec_name: String,
    pub profile: Option<String>,
    pub pix_fmt: Option<String>,
    pub time_base: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub channels: Option<u32>,
    pub sample_rate: Option<u32>,
    pub is_attached_pic: bool,
    pub tags: HashMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProbedMedia {
    pub format_name: String,
    pub duration_seconds: Option<f64>,
    pub bit_rate: Option<u64>,
    pub tags: HashMap<String, String>,
    pub streams: Vec<ProbedStream>,
}

impl ProbedMedia {
    pub fn video_streams(&self) -> Vec<&ProbedStream> {
        let primary: Vec<&ProbedStream> = self
            .streams
            .iter()
            .filter(|stream| stream.codec_type == "video" && !stream.is_attached_pic)
            .collect();
        if !primary.is_empty() {
            return primary;
        }
        self.streams
            .iter()
            .filter(|stream| stream.codec_type == "video")
            .collect()
    }

    pub fn audio_streams(&self) -> Vec<&ProbedStream> {
        self.streams
            .iter()
            .filter(|stream| stream.codec_type == "audio")
            .collect()
    }

    pub fn first_incompatible_video_codec(&self, target_ext: &str) -> Option<&str> {
        let streams = self.video_streams();
        for stream in streams {
            if !is_video_codec_compatible_with_container(&stream.codec_name, target_ext) {
                return Some(stream.codec_name.as_str());
            }
        }
        None
    }

    pub fn first_incompatible_audio_codec(&self, target_ext: &str) -> Option<&str> {
        let streams = self.audio_streams();
        for stream in streams {
            if !is_audio_codec_compatible_with_container(&stream.codec_name, target_ext) {
                return Some(stream.codec_name.as_str());
            }
        }
        None
    }

    pub fn can_copy_video_to(&self, target_ext: &str) -> bool {
        let streams = self.video_streams();
        !streams.is_empty()
            && streams.iter().all(|stream| {
                is_video_codec_compatible_with_container(&stream.codec_name, target_ext)
            })
    }

    pub fn can_copy_audio_to(&self, target_ext: &str) -> bool {
        let streams = self.audio_streams();
        !streams.is_empty()
            && streams.iter().all(|stream| {
                is_audio_codec_compatible_with_container(&stream.codec_name, target_ext)
            })
    }
}

static PROBE_CACHE: OnceLock<RwLock<HashMap<BinaryFingerprint, ProbedMedia>>> = OnceLock::new();

fn probe_cache() -> &'static RwLock<HashMap<BinaryFingerprint, ProbedMedia>> {
    PROBE_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn parse_optional_string(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn parse_optional_u32(value: Option<&Value>) -> Option<u32> {
    let val = value?;
    if let Some(n) = val.as_u64() {
        return u32::try_from(n).ok();
    }
    val.as_str()?.trim().parse::<u32>().ok()
}

fn parse_optional_u64(value: Option<&Value>) -> Option<u64> {
    let val = value?;
    if let Some(n) = val.as_u64() {
        return Some(n);
    }
    val.as_str()?.trim().parse::<u64>().ok()
}

fn parse_optional_f64(value: Option<&Value>) -> Option<f64> {
    let val = value?;
    let parsed = if let Some(n) = val.as_f64() {
        Some(n)
    } else {
        val.as_str()?.trim().parse::<f64>().ok()
    }?;
    (parsed.is_finite() && parsed >= 0.0).then_some(parsed)
}

fn parse_tags(value: Option<&Value>) -> HashMap<String, String> {
    let mut result = HashMap::new();
    let Some(map) = value.and_then(Value::as_object) else {
        return result;
    };
    for (k, v) in map {
        if let Some(text) = v.as_str() {
            result.insert(k.clone(), text.to_string());
        } else if !v.is_null() {
            result.insert(k.clone(), v.to_string());
        }
    }
    result
}

pub fn parse_ffprobe_json(raw_json: &str) -> Result<ProbedMedia, String> {
    let root: Value = serde_json::from_str(raw_json)
        .map_err(|error| format!("Failed to parse ffprobe JSON output: {error}"))?;
    let format = root.get("format");
    let format_name = format
        .and_then(|f| f.get("format_name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let duration_seconds = format.and_then(|f| parse_optional_f64(f.get("duration")));
    let bit_rate = format.and_then(|f| parse_optional_u64(f.get("bit_rate")));
    let tags = format
        .map(|f| parse_tags(f.get("tags")))
        .unwrap_or_default();

    let mut streams = Vec::new();
    if let Some(raw_streams) = root.get("streams").and_then(Value::as_array) {
        for (fallback_idx, stream) in raw_streams.iter().enumerate() {
            let index = stream
                .get("index")
                .and_then(Value::as_u64)
                .map(|n| n as usize)
                .unwrap_or(fallback_idx);
            let codec_type = stream
                .get("codec_type")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            let codec_name = stream
                .get("codec_name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            let is_attached_pic = stream
                .get("disposition")
                .and_then(|d| d.get("attached_pic"))
                .and_then(Value::as_i64)
                == Some(1);

            streams.push(ProbedStream {
                index,
                codec_type,
                codec_name,
                profile: parse_optional_string(stream.get("profile")),
                pix_fmt: parse_optional_string(stream.get("pix_fmt")),
                time_base: parse_optional_string(stream.get("time_base")),
                width: parse_optional_u32(stream.get("width")),
                height: parse_optional_u32(stream.get("height")),
                channels: parse_optional_u32(stream.get("channels")),
                sample_rate: parse_optional_u32(stream.get("sample_rate")),
                is_attached_pic,
                tags: parse_tags(stream.get("tags")),
            });
        }
    }

    Ok(ProbedMedia {
        format_name,
        duration_seconds,
        bit_rate,
        tags,
        streams,
    })
}

pub fn probe_media_file(ffprobe_path: &Path, input_path: &Path) -> Result<ProbedMedia, String> {
    if !input_path.is_file() {
        return Err(format!(
            "Input file '{}' does not exist.",
            input_path.display()
        ));
    }

    let fingerprint = binary_fingerprint(input_path);
    if let Some(ref fp) = fingerprint {
        if let Ok(cache) = probe_cache().read() {
            if let Some(cached) = cache.get(fp) {
                return Ok(cached.clone());
            }
        }
    }

    let output = new_hidden_command(ffprobe_path)
        .args([
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
        ])
        .arg(input_path)
        .output()
        .map_err(|error| format!("Unable to execute ffprobe: {error}"))?;

    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if detail.is_empty() {
            "ffprobe failed to inspect the input media.".to_string()
        } else {
            format!("ffprobe failed: {detail}")
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let parsed = parse_ffprobe_json(&stdout)?;

    if let Some(fp) = fingerprint {
        if let Ok(mut cache) = probe_cache().write() {
            if cache.len() >= MAX_PROBE_CACHE_ENTRIES {
                cache.clear();
            }
            cache.insert(fp, parsed.clone());
        }
    }

    Ok(parsed)
}

pub fn detect_animated_image(path: &Path) -> bool {
    let Ok(bytes) = std::fs::read(path) else {
        return false;
    };
    detect_animated_image_bytes(&bytes)
}

pub fn detect_animated_image_bytes(bytes: &[u8]) -> bool {
    if bytes.len() < 12 {
        return false;
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return is_animated_gif(bytes);
    }
    if &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return is_animated_webp(bytes);
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return is_animated_png(bytes);
    }
    false
}

fn skip_gif_sub_blocks(bytes: &[u8], mut pos: usize) -> Option<usize> {
    loop {
        let len = *bytes.get(pos)? as usize;
        pos += 1;
        if len == 0 {
            return Some(pos);
        }
        pos = pos.checked_add(len)?;
        if pos > bytes.len() {
            return None;
        }
    }
}

fn is_animated_gif(bytes: &[u8]) -> bool {
    if bytes.len() < 13 {
        return false;
    }
    let packed = bytes[10];
    let mut pos = 13usize;
    if packed & 0x80 != 0 {
        let gct_size = 3usize * (1usize << ((packed & 0x07) + 1));
        pos = match pos.checked_add(gct_size) {
            Some(next) if next <= bytes.len() => next,
            _ => return false,
        };
    }

    let mut frame_count = 0u32;
    while pos < bytes.len() {
        match bytes[pos] {
            0x2C => {
                frame_count += 1;
                if frame_count >= 2 {
                    return true;
                }
                if pos + 10 > bytes.len() {
                    break;
                }
                let local_packed = bytes[pos + 9];
                pos += 10;
                if local_packed & 0x80 != 0 {
                    let lct_size = 3usize * (1usize << ((local_packed & 0x07) + 1));
                    pos = match pos.checked_add(lct_size) {
                        Some(next) if next <= bytes.len() => next,
                        _ => break,
                    };
                }
                pos += 1;
                pos = match skip_gif_sub_blocks(bytes, pos) {
                    Some(next) => next,
                    None => break,
                };
            }
            0x21 => {
                pos += 2;
                pos = match skip_gif_sub_blocks(bytes, pos) {
                    Some(next) => next,
                    None => break,
                };
            }
            0x3B => break,
            _ => break,
        }
    }
    false
}

fn is_animated_webp(bytes: &[u8]) -> bool {
    let mut pos = 12usize;
    while pos + 8 <= bytes.len() {
        let fourcc = &bytes[pos..pos + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ]) as usize;
        pos += 8;
        if fourcc == b"ANIM" {
            return true;
        }
        if fourcc == b"VP8X" && chunk_size >= 1 {
            if let Some(&flags) = bytes.get(pos) {
                if flags & 0x02 != 0 {
                    return true;
                }
            }
        }
        let padded = chunk_size.saturating_add(chunk_size & 1);
        pos = match pos.checked_add(padded) {
            Some(next) if next <= bytes.len() => next,
            _ => break,
        };
    }
    false
}

fn is_animated_png(bytes: &[u8]) -> bool {
    let mut pos = 8usize;
    while pos + 12 <= bytes.len() {
        let chunk_len =
            u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]])
                as usize;
        let chunk_type = &bytes[pos + 4..pos + 8];
        let data_start = pos + 8;
        if chunk_type == b"acTL" && chunk_len >= 4 && data_start + 4 <= bytes.len() {
            let num_frames = u32::from_be_bytes([
                bytes[data_start],
                bytes[data_start + 1],
                bytes[data_start + 2],
                bytes[data_start + 3],
            ]);
            return num_frames > 1;
        }
        if chunk_type == b"IDAT" || chunk_type == b"IEND" {
            return false;
        }
        pos = match data_start
            .checked_add(chunk_len)
            .and_then(|v| v.checked_add(4))
        {
            Some(next) if next <= bytes.len() => next,
            _ => break,
        };
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ffprobe_streams_and_evaluates_container_compatibility() {
        let ogv_json = r#"{
            "format": { "format_name": "ogg", "duration": "2.500", "bit_rate": "500000" },
            "streams": [
                {
                    "index": 0,
                    "codec_type": "video",
                    "codec_name": "theora",
                    "pix_fmt": "yuv420p",
                    "time_base": "1/25",
                    "width": 320,
                    "height": 240,
                    "disposition": { "attached_pic": 0 }
                },
                {
                    "index": 1,
                    "codec_type": "audio",
                    "codec_name": "vorbis",
                    "channels": 2,
                    "sample_rate": "44100"
                }
            ]
        }"#;
        let probed = parse_ffprobe_json(ogv_json).unwrap();
        assert_eq!(probed.format_name, "ogg");
        assert_eq!(probed.duration_seconds, Some(2.5));
        assert!(!probed.can_copy_video_to("webm"));
        assert_eq!(
            probed.first_incompatible_video_codec("webm"),
            Some("theora")
        );
        assert!(probed.can_copy_audio_to("webm"));
        assert!(!probed.can_copy_audio_to("opus"));
        assert_eq!(
            probed.first_incompatible_audio_codec("opus"),
            Some("vorbis")
        );
    }

    #[test]
    fn ignores_attached_pic_stream_when_checking_video_copy() {
        let mp4_json = r#"{
            "format": { "format_name": "matroska,webm", "duration": "10.0" },
            "streams": [
                { "index": 0, "codec_type": "video", "codec_name": "h264", "disposition": { "attached_pic": 0 } },
                { "index": 1, "codec_type": "audio", "codec_name": "aac" },
                { "index": 2, "codec_type": "video", "codec_name": "png", "disposition": { "attached_pic": 1 } }
            ]
        }"#;
        let probed = parse_ffprobe_json(mp4_json).unwrap();
        assert!(probed.can_copy_video_to("mp4"));
        assert!(probed.can_copy_audio_to("mp4"));
    }

    #[test]
    fn detects_animated_gif_webp_and_apng_headers() {
        let animated_gif = [
            b'G', b'I', b'F', b'8', b'9', b'a', 1, 0, 1, 0, 0x00, 0, 0,
            0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0x00, 2, 0x00,
            0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0x00, 2, 0x00,
            0x3B,
        ];
        assert!(detect_animated_image_bytes(&animated_gif));

        let static_gif = [
            b'G', b'I', b'F', b'8', b'9', b'a', 1, 0, 1, 0, 0x00, 0, 0, 0x2C, 0, 0, 0, 0, 1, 0, 1,
            0, 0x00, 2, 0x00, 0x3B,
        ];
        assert!(!detect_animated_image_bytes(&static_gif));

        let mut animated_webp = Vec::new();
        animated_webp.extend_from_slice(b"RIFF");
        animated_webp.extend_from_slice(&22u32.to_le_bytes());
        animated_webp.extend_from_slice(b"WEBP");
        animated_webp.extend_from_slice(b"VP8X");
        animated_webp.extend_from_slice(&10u32.to_le_bytes());
        animated_webp.extend_from_slice(&[0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert!(detect_animated_image_bytes(&animated_webp));

        animated_webp[20] = 0x00;
        assert!(!detect_animated_image_bytes(&animated_webp));

        let mut apng = Vec::new();
        apng.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        apng.extend_from_slice(&8u32.to_be_bytes());
        apng.extend_from_slice(b"acTL");
        apng.extend_from_slice(&3u32.to_be_bytes());
        apng.extend_from_slice(&0u32.to_be_bytes());
        apng.extend_from_slice(&0u32.to_be_bytes());
        assert!(detect_animated_image_bytes(&apng));

        let mut static_png = Vec::new();
        static_png.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        static_png.extend_from_slice(&0u32.to_be_bytes());
        static_png.extend_from_slice(b"IDAT");
        static_png.extend_from_slice(&0u32.to_be_bytes());
        assert!(!detect_animated_image_bytes(&static_png));
    }
}
