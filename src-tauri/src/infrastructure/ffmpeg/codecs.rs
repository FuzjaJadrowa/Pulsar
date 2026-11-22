pub fn map_video_codec(value: &str) -> String {
    match value.to_lowercase().as_str() {
        "h264" => "libx264",
        "h265" | "hevc" => "libx265",
        "av1" => "libsvtav1",
        "vp9" => "libvpx-vp9",
        "vp8" => "libvpx",
        "mpeg2" => "mpeg2video",
        "mpeg4" => "mpeg4",
        "h263" => "h263",
        "theora" => "libtheora",
        "wmv" => "wmv2",
        "prores" => "prores_ks",
        "gif" => "gif",
        other => other,
    }
    .to_string()
}

pub fn map_audio_codec(value: &str) -> String {
    match value.to_lowercase().as_str() {
        "aac" => "aac",
        "mp3" => "libmp3lame",
        "opus" => "libopus",
        "vorbis" => "libvorbis",
        "flac" => "flac",
        "alac" => "alac",
        "wav" => "pcm_s16le",
        "aiff" => "pcm_s16be",
        "ac3" => "ac3",
        "wma" => "wmav2",
        "dts" => "dca",
        "lpcm" => "pcm_s16le",
        "midi" => "copy",
        "amr" => "libopencore_amrnb",
        "amr-wb" => "libopencore_amrwb",
        "he-aac" => "aac",
        other => other,
    }
    .to_string()
}

pub fn default_audio_codec_for_format(format: &str) -> String {
    let fmt = format.trim().trim_start_matches('.').to_lowercase();
    match fmt.as_str() {
        "mp3" => "libmp3lame".to_string(),
        "aac" | "m4a" => "aac".to_string(),
        "flac" => "flac".to_string(),
        "wav" => "pcm_s16le".to_string(),
        "aiff" => "pcm_s16be".to_string(),
        "ogg" => "libvorbis".to_string(),
        "opus" => "libopus".to_string(),
        "wma" => "wmav2".to_string(),
        "ac3" => "ac3".to_string(),
        "alac" => "alac".to_string(),
        "webm" | "ogv" => "libopus".to_string(),
        _ => "aac".to_string(),
    }
}

pub fn extract_file_extension(path: &str) -> String {
    std::path::Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .trim_start_matches('.')
        .to_lowercase()
}

pub fn normalize_ffprobe_codec(codec_name: &str) -> String {
    match codec_name.trim().to_ascii_lowercase().as_str() {
        "h264" | "avc" | "avc1" | "libx264" => "h264",
        "hevc" | "h265" | "hvc1" | "hev1" | "libx265" => "hevc",
        "av1" | "av01" | "libsvtav1" | "libaom-av1" => "av1",
        "vp9" | "vp09" | "libvpx-vp9" => "vp9",
        "vp8" | "libvpx" => "vp8",
        "theora" | "libtheora" => "theora",
        "mpeg2video" | "mpeg2" => "mpeg2video",
        "mpeg4" => "mpeg4",
        "prores" | "prores_ks" => "prores",
        "aac" => "aac",
        "mp3" | "libmp3lame" => "mp3",
        "opus" | "libopus" => "opus",
        "vorbis" | "libvorbis" => "vorbis",
        "flac" => "flac",
        "alac" => "alac",
        "ac3" => "ac3",
        "eac3" => "eac3",
        "dts" | "dca" => "dts",
        "mp2" => "mp2",
        other => other,
    }
    .to_string()
}

/// Evaluates stream-copy compatibility using the actual ffprobe codec name against the
/// target muxer/container rather than guessing from file extensions (C02).
pub fn is_audio_codec_compatible_with_container(codec_name: &str, target_ext: &str) -> bool {
    let codec = normalize_ffprobe_codec(codec_name);
    let tgt = target_ext
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase();
    if codec.is_empty() || tgt.is_empty() {
        return false;
    }

    match tgt.as_str() {
        "mp3" => codec == "mp3",
        "aac" => codec == "aac",
        "flac" => codec == "flac",
        "opus" => codec == "opus",
        "m4a" => matches!(codec.as_str(), "aac" | "alac"),
        "ogg" | "ogv" => matches!(codec.as_str(), "vorbis" | "opus" | "flac"),
        "webm" => matches!(codec.as_str(), "opus" | "vorbis"),
        "wav" => matches!(
            codec.as_str(),
            "pcm_s16le" | "pcm_s24le" | "pcm_s32le" | "pcm_u8" | "pcm_f32le"
        ),
        "aiff" => matches!(
            codec.as_str(),
            "pcm_s16be" | "pcm_s24be" | "pcm_s32be" | "pcm_s8"
        ),
        "mp4" | "m4v" => matches!(
            codec.as_str(),
            "aac" | "mp3" | "ac3" | "eac3" | "flac" | "opus" | "alac"
        ),
        "mov" => matches!(
            codec.as_str(),
            "aac"
                | "alac"
                | "mp3"
                | "flac"
                | "ac3"
                | "eac3"
                | "pcm_s16le"
                | "pcm_s16be"
                | "pcm_s24le"
                | "pcm_s24be"
                | "pcm_f32le"
        ),
        "mkv" => matches!(
            codec.as_str(),
            "aac"
                | "mp3"
                | "opus"
                | "vorbis"
                | "flac"
                | "ac3"
                | "eac3"
                | "dts"
                | "alac"
                | "mp2"
                | "pcm_s16le"
                | "pcm_s16be"
                | "pcm_s24le"
                | "pcm_s24be"
                | "wmav1"
                | "wmav2"
        ),
        "flv" => matches!(codec.as_str(), "aac" | "mp3"),
        "avi" => matches!(codec.as_str(), "mp3" | "ac3" | "aac" | "pcm_s16le" | "mp2"),
        "ts" => matches!(codec.as_str(), "aac" | "ac3" | "eac3" | "mp3" | "mp2"),
        "vob" => matches!(codec.as_str(), "ac3" | "mp2" | "dts" | "pcm_s16be"),
        "wma" | "wmv" => matches!(codec.as_str(), "wmav1" | "wmav2" | "wmapro"),
        _ => false,
    }
}

/// Evaluates video stream-copy compatibility using the actual ffprobe codec name against
/// the target muxer/container rather than guessing from file extensions (C02).
pub fn is_video_codec_compatible_with_container(codec_name: &str, target_ext: &str) -> bool {
    let codec = normalize_ffprobe_codec(codec_name);
    let tgt = target_ext
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase();
    if codec.is_empty() || tgt.is_empty() {
        return false;
    }

    match tgt.as_str() {
        "gif" => codec == "gif",
        "webm" => matches!(codec.as_str(), "vp8" | "vp9" | "av1"),
        "ogv" => matches!(codec.as_str(), "theora" | "vp8" | "vp9"),
        "mp4" | "m4v" => matches!(
            codec.as_str(),
            "h264" | "hevc" | "av1" | "vp9" | "mpeg4" | "mpeg2video" | "mjpeg"
        ),
        "mov" => matches!(
            codec.as_str(),
            "h264" | "hevc" | "av1" | "prores" | "mpeg4" | "mpeg2video" | "mjpeg" | "dvvideo"
        ),
        "mkv" => matches!(
            codec.as_str(),
            "h264"
                | "hevc"
                | "vp8"
                | "vp9"
                | "av1"
                | "mpeg4"
                | "mpeg2video"
                | "theora"
                | "prores"
                | "wmv1"
                | "wmv2"
                | "wmv3"
                | "vc1"
                | "flv1"
                | "mjpeg"
        ),
        "avi" => matches!(
            codec.as_str(),
            "h264"
                | "mpeg4"
                | "mpeg2video"
                | "msmpeg4v2"
                | "msmpeg4v3"
                | "mjpeg"
                | "dvvideo"
                | "wmv2"
        ),
        "flv" => matches!(codec.as_str(), "h264" | "flv1" | "vp6" | "vp6f" | "vp6a"),
        "ts" => matches!(codec.as_str(), "h264" | "hevc" | "mpeg2video" | "mpeg4"),
        "vob" => matches!(codec.as_str(), "mpeg2video" | "mpeg1video"),
        "wmv" => matches!(codec.as_str(), "wmv1" | "wmv2" | "wmv3" | "vc1"),
        _ => false,
    }
}

pub fn map_video_codec_hw(codec: &str, hwaccel: &str) -> String {
    let codec_lower = codec.to_lowercase();
    let hw_lower = hwaccel.to_lowercase();

    match codec_lower.as_str() {
        "h264" => {
            if hw_lower.contains("cuda") {
                "h264_nvenc".to_string()
            } else if hw_lower.contains("qsv") {
                "h264_qsv".to_string()
            } else if hw_lower.contains("amf") {
                "h264_amf".to_string()
            } else if hw_lower.contains("videotoolbox") {
                "h264_videotoolbox".to_string()
            } else if hw_lower.contains("vaapi") {
                "h264_vaapi".to_string()
            } else {
                "libx264".to_string()
            }
        }
        "h265" | "hevc" => {
            if hw_lower.contains("cuda") {
                "hevc_nvenc".to_string()
            } else if hw_lower.contains("qsv") {
                "hevc_qsv".to_string()
            } else if hw_lower.contains("amf") {
                "hevc_amf".to_string()
            } else if hw_lower.contains("videotoolbox") {
                "hevc_videotoolbox".to_string()
            } else if hw_lower.contains("vaapi") {
                "hevc_vaapi".to_string()
            } else {
                "libx265".to_string()
            }
        }
        "av1" => {
            if hw_lower.contains("cuda") {
                "av1_nvenc".to_string()
            } else if hw_lower.contains("qsv") {
                "av1_qsv".to_string()
            } else if hw_lower.contains("amf") {
                "av1_amf".to_string()
            } else if hw_lower.contains("vaapi") {
                "av1_vaapi".to_string()
            } else {
                "libsvtav1".to_string()
            }
        }
        "vp9" => {
            if hw_lower.contains("qsv") {
                "vp9_qsv".to_string()
            } else if hw_lower.contains("vaapi") {
                "vp9_vaapi".to_string()
            } else {
                "libvpx-vp9".to_string()
            }
        }
        "copy" => "copy".to_string(),
        other => map_video_codec(other),
    }
}
use super::hwaccel::find_vaapi_device;
use crate::infrastructure::platform::new_hidden_command;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct BinaryFingerprint {
    path: PathBuf,
    modified_nanos: u128,
    len: u64,
}

pub fn binary_fingerprint(path: &Path) -> Option<BinaryFingerprint> {
    let metadata = std::fs::metadata(path).ok()?;
    let modified_nanos = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    Some(BinaryFingerprint {
        path: path.to_path_buf(),
        modified_nanos,
        len: metadata.len(),
    })
}

static ENCODER_LISTING_CACHE: OnceLock<RwLock<HashMap<BinaryFingerprint, HashSet<String>>>> =
    OnceLock::new();
static SMOKE_TEST_CACHE: OnceLock<RwLock<HashMap<(BinaryFingerprint, String), bool>>> =
    OnceLock::new();

fn encoder_listing_cache() -> &'static RwLock<HashMap<BinaryFingerprint, HashSet<String>>> {
    ENCODER_LISTING_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn smoke_test_cache() -> &'static RwLock<HashMap<(BinaryFingerprint, String), bool>> {
    SMOKE_TEST_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn parse_encoder_listing(listing: &str) -> HashSet<String> {
    listing
        .lines()
        .filter_map(|line| line.split_whitespace().nth(1))
        .map(str::to_string)
        .collect()
}

pub fn get_available_encoders(ffmpeg_path: &Path) -> Result<HashSet<String>, String> {
    let fingerprint = binary_fingerprint(ffmpeg_path);
    if let Some(ref fp) = fingerprint {
        if let Ok(cache) = encoder_listing_cache().read() {
            if let Some(cached) = cache.get(fp) {
                return Ok(cached.clone());
            }
        }
    }

    let output = new_hidden_command(ffmpeg_path)
        .args(["-hide_banner", "-encoders"])
        .output()
        .map_err(|error| format!("Unable to inspect FFmpeg encoders: {error}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if detail.is_empty() {
            "Unable to list encoders from the configured FFmpeg binary.".to_string()
        } else {
            format!("Unable to list FFmpeg encoders: {detail}")
        });
    }

    let listing = String::from_utf8_lossy(&output.stdout);
    let encoders = parse_encoder_listing(&listing);
    if let Some(fp) = fingerprint {
        if let Ok(mut cache) = encoder_listing_cache().write() {
            cache.insert(fp, encoders.clone());
        }
    }
    Ok(encoders)
}

pub fn ffmpeg_encoder_smoke_test(ffmpeg_path: &Path, encoder: &str) -> bool {
    if !ffmpeg_path.exists() || encoder.is_empty() {
        return false;
    }

    let fingerprint = binary_fingerprint(ffmpeg_path);
    if let Some(ref fp) = fingerprint {
        if let Ok(cache) = smoke_test_cache().read() {
            if let Some(&cached) = cache.get(&(fp.clone(), encoder.to_string())) {
                return cached;
            }
        }
    }

    // Avoid spawning a probe when the FFmpeg build does not even include this encoder.
    if let Ok(available) = get_available_encoders(ffmpeg_path) {
        if !available.contains(encoder) {
            if let Some(fp) = fingerprint {
                if let Ok(mut cache) = smoke_test_cache().write() {
                    cache.insert((fp, encoder.to_string()), false);
                }
            }
            return false;
        }
    }

    let mut cmd = new_hidden_command(ffmpeg_path);
    if encoder.ends_with("_vaapi") {
        let Some(device) = find_vaapi_device() else {
            if let Some(fp) = fingerprint {
                if let Ok(mut cache) = smoke_test_cache().write() {
                    cache.insert((fp, encoder.to_string()), false);
                }
            }
            return false;
        };
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-vaapi_device",
            &device,
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=256x256:d=0.1",
            "-vf",
            "format=nv12,hwupload",
            "-frames:v",
            "1",
            "-c:v",
            encoder,
            "-f",
            "null",
            "-",
        ]);
    } else {
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=256x256:d=0.1",
            "-pix_fmt",
            "yuv420p",
            "-frames:v",
            "1",
            "-c:v",
            encoder,
            "-f",
            "null",
            "-",
        ]);
    }

    let ok = cmd.output().is_ok_and(|result| result.status.success());
    if let Some(fp) = fingerprint {
        if let Ok(mut cache) = smoke_test_cache().write() {
            cache.insert((fp, encoder.to_string()), ok);
        }
    }
    ok
}

pub fn validate_ffmpeg_encoders(ffmpeg_path: &Path, args: &[String]) -> Result<(), String> {
    let requested: Vec<&str> = args
        .windows(2)
        .filter(|pair| pair[0] == "-c:v" || pair[0] == "-c:a")
        .map(|pair| pair[1].as_str())
        .filter(|codec| *codec != "copy")
        .collect();
    if requested.is_empty() {
        return Ok(());
    }

    let available = get_available_encoders(ffmpeg_path)?;
    for encoder in requested {
        if !available.contains(encoder) {
            return Err(format!(
                "The configured FFmpeg build does not include the '{encoder}' encoder."
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
fn ffmpeg_listing_has_encoder(listing: &str, encoder: &str) -> bool {
    parse_encoder_listing(listing).contains(encoder)
}

#[cfg(test)]
mod tests {
    use super::ffmpeg_listing_has_encoder;

    #[test]
    fn encoder_lookup_matches_encoder_column_only() {
        let listing =
            "Encoders:\n V..... h264_nvenc NVIDIA NVENC H.264 encoder\n V..... gif GIF encoder";
        assert!(ffmpeg_listing_has_encoder(listing, "h264_nvenc"));
        assert!(ffmpeg_listing_has_encoder(listing, "gif"));
        assert!(!ffmpeg_listing_has_encoder(listing, "libx264"));
    }
}
