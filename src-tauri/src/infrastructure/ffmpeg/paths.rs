use std::path::{Path, PathBuf};

pub fn get_ffmpeg_path() -> PathBuf {
    let name = if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    crate::infrastructure::platform::get_requirements_path().join(name)
}

pub fn get_ffprobe_path() -> PathBuf {
    let name = if cfg!(target_os = "windows") {
        "ffprobe.exe"
    } else {
        "ffprobe"
    };
    crate::infrastructure::platform::get_requirements_path().join(name)
}

pub fn resolve_ffprobe_path(ffmpeg_path: &Path) -> PathBuf {
    let name = if cfg!(target_os = "windows") {
        "ffprobe.exe"
    } else {
        "ffprobe"
    };
    if let Some(parent) = ffmpeg_path.parent() {
        let sibling = parent.join(name);
        if sibling.is_file() {
            return sibling;
        }
    }
    let bundled = get_ffprobe_path();
    if bundled.is_file() {
        return bundled;
    }
    PathBuf::from(name)
}
