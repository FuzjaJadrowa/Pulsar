export interface MediaStreamMetadata {
  index?: number | null;
  codec_type?: string;
  codec_name?: string;
  profile?: string | null;
  pix_fmt?: string | null;
  time_base?: string | null;
  width?: number | null;
  height?: number | null;
  channels?: number | null;
  sample_rate?: number | null;
  is_attached_pic?: boolean;
  tags?: Record<string, string>;
}

export interface MediaFileMetadata {
  path: string;
  name?: string;
  category?: string;
  extension?: string;
  format?: string;
  format_name?: string;
  size_bytes?: number;
  duration_seconds?: number;
  duration_string?: string;
  width?: number;
  height?: number;
  is_animated?: boolean;
  frame_count?: number;
  video_codec?: string;
  audio_codec?: string;
  streams?: MediaStreamMetadata[];
}

export function isMediaFileMetadata(
  value: unknown,
): value is MediaFileMetadata {
  if (!value || typeof value !== "object") return false;
  const metadata = value as Record<string, unknown>;
  return typeof metadata.path === "string" && metadata.path.trim().length > 0;
}
