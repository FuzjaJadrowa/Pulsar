import { describe, expect, it } from "vitest";
import { isMediaFileMetadata } from "./media";

describe("isMediaFileMetadata", () => {
  it("requires a non-empty file path before accepting metadata", () => {
    expect(
      isMediaFileMetadata({ path: "C:/media/video.mp4", category: "video" }),
    ).toBe(true);
    expect(
      isMediaFileMetadata({
        path: "C:/media/anim.gif",
        category: "image",
        is_animated: true,
        frame_count: 3,
      }),
    ).toBe(true);
    expect(
      isMediaFileMetadata({
        path: "C:/media/clip.ogv",
        category: "video",
        video_codec: "theora",
        audio_codec: "vorbis",
        streams: [
          { index: 0, codec_type: "video", codec_name: "theora" },
          { index: 1, codec_type: "audio", codec_name: "vorbis" },
        ],
      }),
    ).toBe(true);
    expect(isMediaFileMetadata({ path: "  " })).toBe(false);
    expect(isMediaFileMetadata({ category: "video" })).toBe(false);
    expect(isMediaFileMetadata(null)).toBe(false);
  });
});
