import { ICON_ASSETS } from "../../utils/icons";
import React, { useState, useEffect, useRef } from "react";
import { useTranslation } from "../../services/i18n";
import { invoke, listen } from "../../services/tauri";
import { useConfig } from "../../services/config";
import { usePresets } from "../../services/presets";
import { enqueue } from "../queue/queue";
import { animateQueueOrb } from "../queue/animation";
import { useUiState } from "../../services/uiState";
import { showNotification } from "../../services/notifications";
import { detectSourceFromUrl, formatDuration } from "../../utils/format";
import { PathSelector } from "../../components/ui/PathSelector";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { ToggleSwitch } from "../../components/ui/ToggleSwitch";
import { PresetGrid } from "../../components/presets/PresetGrid";
import { useTauriMetadata } from "../../hooks/useTauriMetadata";
import { sanitizeBitrateInput } from "../../utils/bitrate";
import type {
  DownloadPayload,
  DownloaderEvent,
  DownloaderFormat,
  DownloaderMetadata,
  DownloaderPreset,
  DownloaderSearchResult,
  SubtitleOption,
} from "./types";
import styles from "./Downloader.module.css";
import { SearchResults } from "./components/SearchResults";
import { SearchPanel } from "./components/SearchPanel";
import { MetadataInfo } from "./components/MetadataInfo";
import {
  createSubtitleOptions,
  getVideoQualityOptions,
  getFormatHeight,
  getQueueSourceCodecs,
  hasCodec,
  isAudioOnlySourceUrl,
  metadataHasOnlyAudioSources,
} from "./metadata";

const videoFormats = ["MP4", "MKV", "WEBM", "MOV", "FLV", "AVI", "GIF"];
const audioFormats = [
  "MP3",
  "M4A",
  "AAC",
  "OPUS",
  "WAV",
  "FLAC",
  "AIFF",
  "OGG",
];
const audioQualities = ["320kbps", "256kbps", "192kbps", "128kbps", "96kbps"];

import { getFormatEntrySync, loadFormatCatalog } from "../../services/formats";

interface DownloaderProps {
  active?: boolean;
}

export const Downloader: React.FC<DownloaderProps> = ({ active = true }) => {
  const { t } = useTranslation();
  const { config } = useConfig();
  const { presets, loadPreset } = usePresets();

  useEffect(() => {
    loadFormatCatalog().catch(() => {});
  }, []);

  const [url, setUrl] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchMode, setIsSearchMode] = useState(false);
  const [isDashboardVisible, setIsDashboardVisible] = useState(false);
  const [searchResults, setSearchResults] = useState<DownloaderSearchResult[]>(
    [],
  );
  const [searchExiting, setSearchExiting] = useState(false);
  const [provider, setProvider] = useState<
    "ytsearch" | "ytmsearch" | "scsearch"
  >("ytsearch");
  const [pendingMetadataUrl, setPendingMetadataUrl] = useState<string | null>(
    null,
  );

  const {
    metadata,
    isLoading: isAnalyzing,
    fetchMetadata: triggerFetchMetadata,
    reset: resetMetadataState,
    setMetadata,
  } = useTauriMetadata<DownloaderMetadata>({
    pickerCommand: "fetch_metadata_downloader",
    onSuccess: (data) => {
      handleMetadataLoaded(data);
    },
    onError: (err) => {
      showNotification(t("common.error"), err, "error");
    },
  });

  const [duration, setDuration] = useState(0);
  const [mode, setMode] = useState<"video" | "audio">("video");
  const [selectedFormat, setSelectedFormat] = useState<string | null>(null);
  const [selectedQuality, setSelectedQuality] = useState<string | null>(null);
  const [videoCodec, setVideoCodec] = useState<string>("");
  const [audioCodec, setAudioCodec] = useState<string>("");
  const [videoBitrate, setVideoBitrate] = useState("");
  const [audioBitrate, setAudioBitrate] = useState("");
  const [videoFps, setVideoFps] = useState("");
  const [audioSampleRate, setAudioSampleRate] = useState("");

  const currentFormatEntry = selectedFormat
    ? getFormatEntrySync(selectedFormat, false)
    : null;

  const downloaderVideoCodecOptions = [
    { value: "", label: t("common.auto") },
    ...(currentFormatEntry?.video_codecs || []).map((vc) => ({
      value: vc.toLowerCase(),
      label: vc,
    })),
  ];

  const downloaderAudioCodecOptions = [
    { value: "", label: t("common.auto") },
    ...(currentFormatEntry?.audio_codecs || []).map((ac) => ({
      value: ac.toLowerCase(),
      label: ac,
    })),
  ];

  const displayedVideoCodec = videoCodec;
  const displayedAudioCodec = audioCodec;

  useEffect(() => {
    if (
      videoCodec &&
      !downloaderVideoCodecOptions.some((opt) => opt.value === videoCodec)
    ) {
      setVideoCodec("");
    }
    if (
      audioCodec &&
      !downloaderAudioCodecOptions.some((opt) => opt.value === audioCodec)
    ) {
      setAudioCodec("");
    }
  }, [selectedFormat, videoCodec, audioCodec]);
  const [savePath, setSavePath] = useState("");
  const [customFilename, setCustomFilename] = useState("");
  const [filenameDraft, setFilenameDraft] = useState("");
  const [isEditingFilename, setIsEditingFilename] = useState(false);
  const filenameEditOriginalRef = useRef("");

  const [rangeStart, setRangeStart] = useState<number>(0);
  const [rangeEnd, setRangeEnd] = useState<number>(100);
  const [timeStart, setTimeStart] = useState<string>("00:00:00");
  const [timeEnd, setTimeEnd] = useState<string>("00:00:00");

  const [thumbnailAction, setThumbnailAction] = useState<
    "none" | "download" | "embed"
  >("none");
  const [skipSponsors, setSkipSponsors] = useState(false);
  const [embedMetadata, setEmbedMetadata] = useState(false);
  const [muteAudio, setMuteAudio] = useState(false);
  const [customArgs, setCustomArgs] = useState("");

  const [subtitlesAvailable, setSubtitlesAvailable] = useState(true);
  const [downloadSubs, setDownloadSubs] = useState(false);
  const [downloadChat, setDownloadChat] = useState(false);
  const [embedSubs, setEmbedSubs] = useState(false);
  const [subsLang, setSubsLang] = useState("");
  const [subtitleOptions, setSubtitleOptions] = useState<SubtitleOption[]>([]);
  const [metaSubLangs, setMetaSubLangs] = useState<string[]>([]);
  const [metaAutoLangs, setMetaAutoLangs] = useState<string[]>([]);
  const [showLangSuggestions, setShowLangSuggestions] = useState(false);
  const [langSuggestions, setLangSuggestions] = useState<SubtitleOption[]>([]);

  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  const [isAudioOnlySource, setIsAudioOnlySource] = useState(false);
  const [isPlaylist, setIsPlaylist] = useState(false);

  const currentSearchIdRef = useRef<string | null>(null);
  const searchRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSearchTimeout = () => {
    if (searchTimeoutRef.current !== null) {
      clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = null;
    }
  };

  const cancelActiveSearch = () => {
    clearSearchTimeout();
    if (searchRevealTimerRef.current) {
      clearTimeout(searchRevealTimerRef.current);
      searchRevealTimerRef.current = null;
    }
    const activeId = currentSearchIdRef.current;
    currentSearchIdRef.current = null;
    setIsSearching(false);
    if (activeId) {
      invoke("cancel_download", { taskId: activeId }).catch(() => {});
    }
  };

  const urlInputRef = useRef<HTMLInputElement | null>(null);

  const downloaderPresets = presets.filter(
    (p) => p.preset_type === "downloader" && !p.hidden,
  );

  useEffect(() => {
    if (selectedFormat && selectedFormat.toLowerCase() === "gif") {
      setMuteAudio(true);
    }
  }, [selectedFormat]);

  const isGifFormat =
    mode === "video" && selectedFormat?.toLowerCase() === "gif";
  const showAudioCodec = mode !== "video" || (!muteAudio && !isGifFormat);

  const { updateUiState } = useUiState();

  useEffect(() => {
    if (!active) return;
    updateUiState({
      downloaderDashboardVisible: isDashboardVisible,
      downloaderSearchMode: isSearchMode,
      downloaderMode: mode,
      downloaderAudioOnlySource: isAudioOnlySource,
    });
  }, [
    active,
    isDashboardVisible,
    isSearchMode,
    mode,
    isAudioOnlySource,
    updateUiState,
  ]);

  useEffect(() => {
    let isMounted = true;
    const unsubPromise = listen<DownloaderEvent>("download-event", (event) => {
      if (!isMounted) return;
      const payload = event.payload;
      if (!payload || !payload.type) return;

      if (
        payload.type === "search_results" &&
        payload.id === currentSearchIdRef.current
      ) {
        clearSearchTimeout();
        currentSearchIdRef.current = null;
        setIsSearching(false);
        setIsDashboardVisible(false);
        resetMetadataState();
        setIsSearchMode(true);

        if (searchRevealTimerRef.current) {
          clearTimeout(searchRevealTimerRef.current);
        }
        searchRevealTimerRef.current = setTimeout(() => {
          setSearchResults(payload.data || []);
          searchRevealTimerRef.current = null;
        }, 120);
      }

      if (
        payload.id === currentSearchIdRef.current &&
        payload.type === "cancelled"
      ) {
        clearSearchTimeout();
        currentSearchIdRef.current = null;
        setIsSearching(false);
      }

      if (
        payload.id === currentSearchIdRef.current &&
        ((payload.type === "finished" && payload.success === false) ||
          (payload.type === "error" && payload.command !== "cancel"))
      ) {
        clearSearchTimeout();
        currentSearchIdRef.current = null;
        setIsSearching(false);
        showNotification(
          t("common.error"),
          payload.error ||
            payload.message ||
            t("downloader.errors.searchFailed"),
          "error",
        );
        setSearchResults([]);
        setIsSearchMode(true);
      }
    });

    return () => {
      isMounted = false;
      unsubPromise.then((unsub) => unsub());
      clearSearchTimeout();
      if (searchRevealTimerRef.current) {
        clearTimeout(searchRevealTimerRef.current);
      }
      if (currentSearchIdRef.current) {
        invoke("cancel_download", { taskId: currentSearchIdRef.current }).catch(
          () => {},
        );
        currentSearchIdRef.current = null;
      }
    };
  }, [provider]);

  useEffect(() => {
    const q = subsLang.trim().toLowerCase();
    if (!q) {
      setLangSuggestions(subtitleOptions);
      return;
    }
    const matches = subtitleOptions.filter(
      (entry) =>
        entry.code.toLowerCase().includes(q) ||
        entry.languageName.toLowerCase().includes(q) ||
        entry.countryName.toLowerCase().includes(q),
    );
    setLangSuggestions(matches);
  }, [subsLang, subtitleOptions]);

  const looksLikeUrl = (value: string) => {
    return /^https?:\/\//i.test(value.trim());
  };

  const applySourceConstraints = (rawUrl: string) => {
    const audioOnly = isAudioOnlySourceUrl(rawUrl);
    setIsAudioOnlySource(audioOnly);
    if (audioOnly && mode === "video") {
      setMode("audio");
    }
  };

  const triggerShakeInput = () => {
    if (urlInputRef.current) {
      urlInputRef.current.classList.remove("shake-feedback");
      void urlInputRef.current.offsetWidth;
      urlInputRef.current.classList.add("shake-feedback");
    }
  };

  const handleFetch = async () => {
    const raw = url.trim();
    if (!raw) {
      triggerShakeInput();
      return;
    }

    if (looksLikeUrl(raw)) {
      setIsSearchMode(false);
      setIsDashboardVisible(false);
      setSearchResults([]);
      setSearchExiting(false);
      resetMetadataState();
      setPendingMetadataUrl(raw);
      applySourceConstraints(raw);
      triggerFetchMetadata(raw);
    } else {
      if (isSearching) return;
      if (searchRevealTimerRef.current) {
        clearTimeout(searchRevealTimerRef.current);
        searchRevealTimerRef.current = null;
      }
      setIsSearching(true);
      setIsSearchMode(false);
      setIsDashboardVisible(false);
      setSearchResults([]);
      const maxResults = config?.maximum_search_results ?? 10;
      const prefix = `${provider}${maxResults}`;
      const clientTaskId = `search-${Date.now()}-${Math.floor(
        Math.random() * 1000,
      )
        .toString()
        .padStart(3, "0")}`;
      currentSearchIdRef.current = clientTaskId;
      clearSearchTimeout();
      searchTimeoutRef.current = setTimeout(() => {
        if (currentSearchIdRef.current !== clientTaskId) return;
        clearSearchTimeout();
        currentSearchIdRef.current = null;
        setIsSearching(false);
        invoke("cancel_download", { taskId: clientTaskId }).catch(() => {});
        showNotification(
          t("common.error"),
          t("downloader.errors.searchFailed"),
          "error",
        );
      }, 45_000);
      try {
        const taskId = await invoke<string>("search", {
          query: raw,
          prefix,
          clientTaskId,
        });
        if (currentSearchIdRef.current === clientTaskId) {
          currentSearchIdRef.current = taskId;
        }
      } catch (error) {
        console.error("Search invocation failed:", error);
        if (currentSearchIdRef.current === clientTaskId) {
          clearSearchTimeout();
          setIsSearching(false);
          currentSearchIdRef.current = null;
          showNotification(
            t("common.error"),
            t("downloader.errors.searchFailed"),
            "error",
          );
        }
      }
    }
  };

  const handleMetadataLoaded = (data: DownloaderMetadata) => {
    setMetadata(data);
    setCustomFilename("");
    setIsEditingFilename(false);
    if (data?.webpage_url && /^https?:\/\//i.test(data.webpage_url)) {
      setUrl(data.webpage_url);
    }
    const dur = Number(data.duration) || 0;
    setDuration(dur);

    const playlist = !!(
      data._type === "playlist" ||
      data.webpage_url?.includes("list=") ||
      url.includes("list=")
    );
    setIsPlaylist(playlist);

    const parsedVideoQualities = getVideoQualityOptions(data.formats || []);
    setVideoQualityOptions(parsedVideoQualities);

    const subOpts = createSubtitleOptions(
      data,
      config?.language || "en",
      t("downloader.languages.global"),
    );
    setSubtitleOptions(subOpts);
    const sLangs =
      data.subtitles_langs
        ?.map((language) => language.trim())
        .filter(Boolean) || [];
    const aLangs =
      data.auto_captions_langs
        ?.map((language) => language.trim())
        .filter(Boolean) || [];
    setMetaSubLangs(sLangs);
    setMetaAutoLangs(aLangs);

    const hasSubtitles = sLangs.length > 0 || aLangs.length > 0;
    setSubtitlesAvailable(hasSubtitles);
    if (!hasSubtitles) {
      setDownloadSubs(false);
      setDownloadChat(false);
      setEmbedSubs(false);
    }

    const durString = formatDuration(dur);
    setTimeStart("00:00:00");
    setTimeEnd(durString);
    setRangeStart(0);
    setRangeEnd(100);

    const sourceUrl = data.webpage_url || pendingMetadataUrl || url;
    const audioOnlySource =
      isAudioOnlySourceUrl(sourceUrl) ||
      metadataHasOnlyAudioSources(data.formats);
    setIsAudioOnlySource(audioOnlySource);
    const defaultMode = audioOnlySource ? "audio" : "video";
    setMode(defaultMode);
    setSelectedFormat(null);
    setSelectedQuality(null);

    if (isSearchMode) {
      setSearchExiting(true);
      setTimeout(() => {
        setIsSearchMode(false);
        setSearchExiting(false);
        setIsDashboardVisible(true);
      }, 350);
    } else {
      setTimeout(() => {
        setIsDashboardVisible(true);
      }, 150);
    }
  };

  const [videoQualityOptions, setVideoQualityOptions] = useState<string[]>([
    "Best",
  ]);

  const resetToZen = (nextUrl = "") => {
    cancelActiveSearch();
    setUrl(nextUrl);
    setIsDashboardVisible(false);
    setIsSearchMode(false);
    setSearchExiting(false);
    setSearchResults([]);
    resetMetadataState();
    setPendingMetadataUrl(null);
    setDuration(0);
    setSelectedFormat(null);
    setSelectedQuality(null);
    setVideoCodec("");
    setAudioCodec("");
    setVideoBitrate("");
    setAudioBitrate("");
    setVideoFps("");
    setAudioSampleRate("");
    setSubtitleOptions([]);
    setMetaSubLangs([]);
    setMetaAutoLangs([]);
    setDownloadSubs(false);
    setDownloadChat(false);
    setEmbedSubs(false);
    setSubsLang("");
    setMuteAudio(false);
    setCustomArgs("");
    setCustomFilename("");
    setIsEditingFilename(false);
    setThumbnailAction("none");
    clearActivePreset();
    applySourceConstraints("");
  };

  const updateUrlFromInput = (nextUrl: string) => {
    if (isDashboardVisible && nextUrl.trim() !== url.trim()) {
      resetToZen(nextUrl);
      return;
    }
    setUrl(nextUrl);
  };

  const clearActivePreset = () => {
    setActivePresetId(null);
  };

  const handlePaste = async () => {
    try {
      const clipboardText = await invoke<string>("read_clipboard_text");
      if (clipboardText) {
        updateUrlFromInput(clipboardText.trim());
      }
    } catch (e) {
      console.error("Failed to read from clipboard:", e);
    }
  };

  const handlePresetClick = async (presetSummary: DownloaderPreset) => {
    if (!presetSummary.id) return;
    if (activePresetId === presetSummary.id) {
      clearActivePreset();
      return;
    }
    try {
      const preset = await loadPreset(presetSummary.id);
      if (preset && preset.downloader) {
        const d = preset.downloader;
        setVideoBitrate(d.video_bitrate || "");
        setAudioBitrate(d.audio_bitrate || "");
        setVideoFps(d.video_fps || "");
        setAudioSampleRate(d.audio_sample_rate || "");

        if (d.path) {
          setSavePath(d.path);
        }

        const newMode = d.mode === "audio" ? "audio" : "video";
        setMode(newMode);

        setSelectedFormat(d.format ? d.format.toUpperCase() : null);
        setSelectedQuality(
          (newMode === "video" ? d.video_quality : d.audio_quality) || null,
        );
        setVideoCodec(d.video_codec || "");
        setAudioCodec(d.audio_codec || "");

        setSkipSponsors(!!d.skip_sponsors);
        setEmbedMetadata(!!d.embed_metadata);
        setMuteAudio(!!d.mute_audio);
        setDownloadSubs(!!d.download_subtitles);
        setEmbedSubs(!!d.embed_subtitles);
        if (d.subtitles_code) {
          setSubsLang(d.subtitles_code);
        }
        setThumbnailAction(d.embed_thumbnail ? "embed" : "none");
        setActivePresetId(presetSummary.id || null);
      }
    } catch (error) {
      console.error("Failed to load preset:", error);
    }
  };

  const handleRangeStartChange = (val: number) => {
    if (val > rangeEnd) {
      setRangeStart(rangeEnd);
      if (duration > 0)
        setTimeStart(formatDuration(duration * (rangeEnd / 100)));
    } else {
      setRangeStart(val);
      if (duration > 0) setTimeStart(formatDuration(duration * (val / 100)));
    }
    clearActivePreset();
  };

  const handleRangeEndChange = (val: number) => {
    if (val < rangeStart) {
      setRangeEnd(rangeStart);
      if (duration > 0)
        setTimeEnd(formatDuration(duration * (rangeStart / 100)));
    } else {
      setRangeEnd(val);
      if (duration > 0) setTimeEnd(formatDuration(duration * (val / 100)));
    }
    clearActivePreset();
  };

  const parseTimeToSeconds = (str: string) => {
    const parts = str.trim().split(":");
    if (parts.some((part) => !/^\d+$/.test(part))) return Number.NaN;
    const values = parts.map(Number);
    if (values.length === 3 && values[1] < 60 && values[2] < 60) {
      return values[0] * 3600 + values[1] * 60 + values[2];
    }
    if (values.length === 2 && values[1] < 60)
      return values[0] * 60 + values[1];
    return Number.NaN;
  };

  const handleTimeStartChange = (val: string) => {
    let nextValue = val;
    if (duration > 0 && Number.isFinite(parseTimeToSeconds(val))) {
      const seconds = parseTimeToSeconds(val);
      let pct = (seconds / duration) * 100;
      pct = Math.max(0, Math.min(100, pct));
      if (pct > rangeEnd) {
        setRangeStart(rangeEnd);
        nextValue = formatDuration(duration * (rangeEnd / 100));
      } else {
        setRangeStart(pct);
      }
    }
    setTimeStart(nextValue);
    clearActivePreset();
  };

  const handleTimeEndChange = (val: string) => {
    let nextValue = val;
    if (duration > 0 && Number.isFinite(parseTimeToSeconds(val))) {
      const seconds = parseTimeToSeconds(val);
      let pct = (seconds / duration) * 100;
      pct = Math.max(0, Math.min(100, pct));
      if (pct < rangeStart) {
        setRangeEnd(rangeStart);
        nextValue = formatDuration(duration * (rangeStart / 100));
      } else {
        setRangeEnd(pct);
      }
    }
    setTimeEnd(nextValue);
    clearActivePreset();
  };

  const handleSelectSearchResult = async (entry: DownloaderSearchResult) => {
    const targetUrl = resolveResultUrl(entry);
    if (!targetUrl) return;
    setUrl(targetUrl);
    setPendingMetadataUrl(targetUrl);
    triggerFetchMetadata(targetUrl);
  };

  const resolveResultUrl = (entry: DownloaderSearchResult) => {
    const raw = String(entry?.url || "").trim();
    if (raw) {
      if (/^https?:\/\//i.test(raw)) return raw;
      if (raw.startsWith("www.")) return `https://${raw}`;
      if (/^[\w-]{11}$/.test(raw))
        return `https://www.youtube.com/watch?v=${raw}`;
      return raw;
    }
    const id = String(entry?.id || "").trim();
    if (id) return `https://www.youtube.com/watch?v=${id}`;
    return "";
  };

  const parseCustomArgsString = (str: string) => {
    const raw = str.trim();
    if (!raw) return [];
    const args: string[] = [];
    let current = "";
    let quote: string | null = null;
    let escape = false;

    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i];
      if (escape) {
        current += ch;
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (quote) {
        if (ch === quote) {
          quote = null;
        } else {
          current += ch;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (/\s/.test(ch)) {
        if (current.length) {
          args.push(current);
          current = "";
        }
        continue;
      }
      current += ch;
    }
    if (current.length) args.push(current);
    return args;
  };

  const buildDownloadPayload = () => {
    const isTimeRangeActive = !isPlaylist && (rangeStart > 0 || rangeEnd < 100);
    const parsedArgs = config?.advanced_mode
      ? parseCustomArgsString(customArgs)
      : [];
    const targetUrl = (
      metadata?.webpage_url ||
      pendingMetadataUrl ||
      url
    ).trim();
    const qualityHeight =
      mode === "video" ? Number.parseInt(selectedQuality || "", 10) : undefined;
    const estimatedFormats = (metadata?.formats || []).filter(
      (format) =>
        !qualityHeight ||
        !getFormatHeight(format) ||
        getFormatHeight(format) <= qualityHeight,
    );
    const largestKnownSize = (formats: DownloaderFormat[]) =>
      Math.max(
        0,
        ...formats.map((format) =>
          Number(format.filesize || format.filesize_approx || 0),
        ),
      );
    const estimatedBytes =
      mode === "audio"
        ? largestKnownSize(
            estimatedFormats.filter(
              (format) => hasCodec(format.acodec) && !hasCodec(format.vcodec),
            ),
          )
        : largestKnownSize(
            estimatedFormats.filter((format) => hasCodec(format.vcodec)),
          ) +
          largestKnownSize(
            estimatedFormats.filter(
              (format) => hasCodec(format.acodec) && !hasCodec(format.vcodec),
            ),
          );
    const preferredVideoCodec = videoCodec;
    const preferredAudioCodec = audioCodec;
    const queueSourceCodecs = getQueueSourceCodecs(
      metadata?.formats,
      selectedQuality,
      mode === "audio",
    );
    const payload: DownloadPayload = {
      url: targetUrl,
      path: savePath.trim() || config.default_save_path.trim(),
      ...(customFilename.trim()
        ? { custom_filename: customFilename.trim() }
        : {}),
      mode: mode,
      video_format: mode === "video" ? selectedFormat : null,
      video_quality: mode === "video" ? selectedQuality : null,
      audio_format: mode === "audio" ? selectedFormat : null,
      audio_quality: mode === "audio" ? selectedQuality : null,
      video_codec:
        mode === "video" ? preferredVideoCodec || undefined : undefined,
      audio_codec: preferredAudioCodec || undefined,
      display_video_codec: preferredVideoCodec || queueSourceCodecs.videoCodec,
      display_audio_codec: preferredAudioCodec || queueSourceCodecs.audioCodec,
      video_bitrate: videoBitrate || undefined,
      audio_bitrate: audioBitrate || undefined,
      video_fps: videoFps || undefined,
      audio_sample_rate: audioSampleRate || undefined,
      estimated_size_bytes: estimatedBytes || undefined,
      prefer_ffmpeg_while_converting: config.prefer_ffmpeg_while_converting,
      prefer_ffmpeg_while_downloading: config.prefer_ffmpeg_while_downloading,
      is_time_range_active: isTimeRangeActive,
      start_time: timeStart,
      end_time: timeEnd,
      skip_sponsors: skipSponsors,
      embed_tags: embedMetadata,
      embed_thumbnail: thumbnailAction === "embed",
      mute_audio: mode === "video" ? isGifFormat || muteAudio : false,
      download_subs: downloadSubs,
      download_chat: downloadChat,
      subs_code: subsLang.trim(),
      embed_subs: embedSubs,
      meta_sub_langs: metaSubLangs || [],
      meta_auto_langs: metaAutoLangs || [],
    };

    if (payload.mute_audio) {
      payload.audio_codec = undefined;
    }

    if (parsedArgs.length) {
      payload.custom_args = parsedArgs;
    }

    return payload;
  };

  const currentMetaSnapshot = () => {
    return {
      title: metadata?.title || t("common.unknownTitle"),
      thumbnail: metadata?.thumbnail || "",
      path: savePath.trim() || config.default_save_path.trim(),
    };
  };

  const beginFilenameEdit = () => {
    const currentValue = customFilename.trim() || metadata?.title || "";
    filenameEditOriginalRef.current = currentValue.trim();
    setFilenameDraft(currentValue);
    setIsEditingFilename(true);
  };

  const finishFilenameEdit = () => {
    const nextValue = filenameDraft.trim();
    if (!nextValue || nextValue !== filenameEditOriginalRef.current) {
      setCustomFilename(nextValue);
    }
    setIsEditingFilename(false);
  };

  const triggerAnimationOrb = (sourceRect: DOMRect | null) => {
    if (sourceRect) {
      animateQueueOrb(sourceRect);
    }
  };

  const handleDownload = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!isValid) return;
    const sourceRect = e.currentTarget.getBoundingClientRect();
    const payload = buildDownloadPayload();
    const meta = currentMetaSnapshot();

    try {
      await enqueue(
        "download",
        payload,
        { ...meta, source: "download" },
        { autoStart: true, startReason: "download" },
      );
      triggerAnimationOrb(sourceRect);
      resetToZen();
    } catch (error) {
      console.error("Download fail:", error);
      showNotification(t("common.error"), String(error), "error");
    }
  };

  const handleAddToQueue = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!isValid) return;
    const sourceRect = e.currentTarget.getBoundingClientRect();
    const payload = buildDownloadPayload();
    const meta = currentMetaSnapshot();

    try {
      await enqueue(
        "download",
        payload,
        { ...meta, source: "queue" },
        { autoStart: false },
      );
      triggerAnimationOrb(sourceRect);
      resetToZen();
    } catch (error) {
      console.error("Queue add fail:", error);
      showNotification(t("common.error"), String(error), "error");
    }
  };

  const saveThumbnail = async () => {
    const thumbUrl = metadata?.thumbnail;
    if (!thumbUrl) return;
    try {
      await invoke("save_thumbnail_to_disk", { url: thumbUrl });
    } catch (e) {
      console.error("Failed to save thumbnail:", e);
      showNotification(
        t("common.error"),
        t("downloader.thumbnail.saveFailed"),
        "error",
      );
    }
  };

  const isValid = !!(
    selectedFormat &&
    selectedQuality &&
    (savePath.trim().length > 0 || config.default_save_path.trim().length > 0)
  );

  const formatsToRender = mode === "video" ? videoFormats : audioFormats;
  const qualitiesToRender =
    mode === "video" ? videoQualityOptions : audioQualities;

  const currentSource = detectSourceFromUrl(metadata?.webpage_url || url);

  return (
    <div className={`${styles.scope} page-root downloader-page`}>
      <div className="page-scroll app-scroll">
        <SearchPanel
          url={url}
          isDashboardVisible={isDashboardVisible}
          isSearchMode={isSearchMode}
          isSearching={isSearching}
          isAnalyzing={isAnalyzing}
          hasMetadata={Boolean(metadata)}
          isSearchQuery={!looksLikeUrl(url)}
          provider={provider}
          inputRef={urlInputRef}
          onUrlChange={(nextUrl) => {
            if (!nextUrl.trim()) resetToZen();
            else updateUrlFromInput(nextUrl);
          }}
          onPaste={handlePaste}
          onSubmit={handleFetch}
          onClear={() => resetToZen()}
          onProviderChange={setProvider}
        />

        {/* Dashboard Section */}
        <div
          id="dashboard-section"
          className={`dashboard-section ${isDashboardVisible ? "" : "hidden"}`}
        >
          {metadata && (
            <>
              <MetadataInfo
                metadata={metadata}
                duration={duration}
                currentSource={currentSource}
                isEditingFilename={isEditingFilename}
                customFilename={customFilename}
                filenameDraft={filenameDraft}
                onFilenameDraftChange={setFilenameDraft}
                onFinishFilenameEdit={finishFilenameEdit}
                onBeginFilenameEdit={beginFilenameEdit}
              />
              {/* Presets List */}
              {downloaderPresets.length > 0 && (
                <div className="preset-section fade-in" id="preset-section">
                  <span className="option-label">
                    {t("downloader.options.presets")}
                  </span>
                  <PresetGrid
                    id="preset-grid"
                    presets={downloaderPresets}
                    activeId={activePresetId}
                    onSelect={handlePresetClick}
                  />
                </div>
              )}

              {/* Mode Switcher */}
              <div className="mode-switcher fade-in">
                <div
                  className={`switch-option ${mode === "video" ? "active" : ""} ${isAudioOnlySource ? "hidden" : ""}`}
                  onClick={() => {
                    if (!isAudioOnlySource) {
                      setMode("video");
                      setSelectedFormat(null);
                      setSelectedQuality(null);
                      clearActivePreset();
                    }
                  }}
                  id="mode-video"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <use href={ICON_ASSETS["video"]} />
                  </svg>
                  <span>{t("common.mode.video")}</span>
                </div>
                <div
                  className={`switch-option ${mode === "audio" ? "active" : ""}`}
                  onClick={() => {
                    setMode("audio");
                    setSelectedFormat(null);
                    setSelectedQuality(null);
                    clearActivePreset();
                  }}
                  id="mode-audio"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <use href={ICON_ASSETS["audio"]} />
                  </svg>
                  <span>{t("common.mode.audio")}</span>
                </div>
              </div>

              {/* Formats & Qualities Grid */}
              <div id="options-wrapper" className="content-transition">
                <div className="options-grid fade-in">
                  <div className="grid-column">
                    <label>{t("downloader.options.format")}</label>
                    <div className="tiles-container" id="format-list">
                      {formatsToRender.map((format) => (
                        <button
                          key={format}
                          type="button"
                          className={`tile ${selectedFormat === format ? "active" : ""}`}
                          onClick={() => {
                            setSelectedFormat(format);
                            clearActivePreset();
                          }}
                        >
                          <span>{format}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid-column">
                    <label>{t("downloader.options.quality")}</label>
                    <div className="tiles-container" id="quality-list">
                      {qualitiesToRender.map((quality) => (
                        <button
                          key={quality}
                          type="button"
                          className={`tile ${selectedQuality === quality ? "active" : ""}`}
                          onClick={() => {
                            setSelectedQuality(quality);
                            clearActivePreset();
                          }}
                        >
                          <span>{quality}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Save Path input */}
              <PathSelector
                className="path-selector fade-in"
                id="path-input"
                placeholder={t("common.noSavePathSelected")}
                value={savePath}
                onChange={(selected) => {
                  setSavePath(selected);
                  clearActivePreset();
                }}
                pickerCommand="pick_download_directory"
                title={t("common.browse")}
                useLastPathTitle={t("common.useLastPath")}
              />

              {/* Timeline Slicing */}
              {!isPlaylist && (
                <div className="timeline-section fade-in">
                  <div className="time-inputs">
                    <input
                      type="text"
                      className="time-box"
                      id="time-start"
                      value={timeStart}
                      onChange={(e) => handleTimeStartChange(e.target.value)}
                      onBlur={() => {
                        const secs = parseTimeToSeconds(timeStart);
                        if (Number.isFinite(secs))
                          setTimeStart(formatDuration(secs));
                      }}
                    />
                    <div className="slider-track-container">
                      <div className="track-bg"></div>
                      <div
                        className="track-fill"
                        id="range-fill"
                        style={{
                          left: `${rangeStart}%`,
                          right: `${100 - rangeEnd}%`,
                        }}
                      ></div>
                      <input
                        type="range"
                        id="range-start"
                        min="0"
                        max="100"
                        value={rangeStart}
                        onChange={(e) =>
                          handleRangeStartChange(Number(e.target.value))
                        }
                      />
                      <input
                        type="range"
                        id="range-end"
                        min="0"
                        max="100"
                        value={rangeEnd}
                        onChange={(e) =>
                          handleRangeEndChange(Number(e.target.value))
                        }
                      />
                    </div>
                    <input
                      type="text"
                      className="time-box"
                      id="time-end"
                      value={timeEnd}
                      onChange={(e) => handleTimeEndChange(e.target.value)}
                      onBlur={() => {
                        const secs = parseTimeToSeconds(timeEnd);
                        if (Number.isFinite(secs))
                          setTimeEnd(formatDuration(secs));
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Options group (Thumbnail, subtitles, sponsors, metadata, advanced) */}
              <div className="extras-section fade-in">
                <div className="thumb-container">
                  <span className="option-label">
                    {t("downloader.options.thumbnail")}
                  </span>
                  <div className="thumb-preview">
                    {metadata.thumbnail ? (
                      <img src={metadata.thumbnail} alt="" />
                    ) : (
                      <span className="placeholder">
                        {t("downloader.thumbnail.noPreview")}
                      </span>
                    )}
                  </div>
                  <div className="thumb-actions">
                    <button
                      className={`icon-btn-small ${thumbnailAction === "none" ? "active" : ""}`}
                      onClick={() => {
                        setThumbnailAction("none");
                        clearActivePreset();
                      }}
                      title={t("downloader.thumbnail.none")}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <use href={ICON_ASSETS["thumbnail-none"]} />
                      </svg>
                    </button>
                    <button
                      className="icon-btn-small"
                      onClick={saveThumbnail}
                      title={t("downloader.thumbnail.saveToFile")}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <use href={ICON_ASSETS["download-arrow"]} />
                      </svg>
                    </button>
                    <button
                      className={`icon-btn-small ${thumbnailAction === "embed" ? "active" : ""}`}
                      onClick={() => {
                        setThumbnailAction("embed");
                        clearActivePreset();
                      }}
                      title={t("downloader.thumbnail.embedInVideo")}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <use href={ICON_ASSETS["image"]} />
                      </svg>
                    </button>
                  </div>
                </div>

                <div className="option-group">
                  <span className="option-label">
                    {t("downloader.options.other")}
                  </span>
                  <div className="form-row">
                    <ToggleSwitch
                      id="skip-sponsors-toggle"
                      checked={skipSponsors}
                      onChange={(checked) => {
                        setSkipSponsors(checked);
                        clearActivePreset();
                      }}
                    />
                    <span className="toggle-text">
                      {t("common.skipSponsors")}
                    </span>
                  </div>
                  <div className="form-row">
                    <ToggleSwitch
                      id="metadata-toggle"
                      checked={embedMetadata}
                      onChange={(checked) => {
                        setEmbedMetadata(checked);
                        clearActivePreset();
                      }}
                    />
                    <span className="toggle-text">
                      {t("common.embedMetadata")}
                    </span>
                  </div>
                  {mode === "video" && (
                    <div className="form-row video-only">
                      <ToggleSwitch
                        id="mute-audio-toggle"
                        checked={isGifFormat || muteAudio}
                        disabled={isGifFormat}
                        onChange={(checked) => {
                          setMuteAudio(isGifFormat || checked);
                          clearActivePreset();
                        }}
                      />
                      <span className="toggle-text">
                        {t("common.muteAudio")}
                      </span>
                    </div>
                  )}
                  {!!config?.advanced_mode && (
                    <div className="form-row advanced-only">
                      <span className="toggle-text">
                        {t("downloader.options.customArgs")}
                      </span>
                      <input
                        type="text"
                        id="custom-args-input"
                        className="custom-args-input"
                        placeholder={t(
                          "downloader.options.customArgsPlaceholder",
                        )}
                        value={customArgs}
                        onChange={(e) => setCustomArgs(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                  )}
                </div>

                <div
                  className={`option-group subtitles-group ${!subtitlesAvailable ? "hidden" : ""}`}
                  style={{ alignItems: "flex-start" }}
                >
                  <span className="option-label">
                    {t("downloader.options.subtitles")}
                  </span>
                  <div className="form-row subtitles-row">
                    <span className="toggle-text">
                      {t("common.downloadSubtitles")}
                    </span>
                    <ToggleSwitch
                      id="subs-toggle"
                      checked={downloadSubs}
                      disabled={!subtitlesAvailable}
                      onChange={(checked) => {
                        setDownloadSubs(checked);
                        clearActivePreset();
                      }}
                    />
                  </div>

                  {/* Live Chat Download */}
                  {subtitleOptions.some(
                    (s) => s.code.toLowerCase() === "live_chat",
                  ) && (
                    <div
                      className={`form-row live-chat-row ${downloadSubs ? "" : "hidden"}`}
                      id="live-chat-row"
                    >
                      <span className="toggle-text">
                        {t("downloader.options.downloadLiveChat")}
                      </span>
                      <ToggleSwitch
                        id="chat-toggle"
                        checked={downloadChat}
                        onChange={setDownloadChat}
                      />
                    </div>
                  )}

                  {/* Embed Subtitles */}
                  <div
                    className={`form-row embed-subs-row ${downloadSubs ? "visible" : ""}`}
                    id="embed-subs-row"
                  >
                    <span className="toggle-text">
                      {t("common.embedSubtitles")}
                    </span>
                    <ToggleSwitch
                      id="embed-subs-toggle"
                      checked={embedSubs}
                      onChange={(checked) => {
                        setEmbedSubs(checked);
                        clearActivePreset();
                      }}
                    />
                  </div>

                  {/* Language field */}
                  <div
                    id="lang-wrapper"
                    className={`lang-input-wrapper ${downloadSubs ? "visible" : ""}`}
                  >
                    <input
                      type="text"
                      className="lang-input"
                      placeholder={t("common.codeOptional")}
                      value={subsLang}
                      onChange={(e) => setSubsLang(e.target.value)}
                      onFocus={() => setShowLangSuggestions(true)}
                      onBlur={() =>
                        setTimeout(() => setShowLangSuggestions(false), 200)
                      }
                      id="subs-lang"
                      autoComplete="off"
                    />

                    {/* Suggestions list */}
                    {showLangSuggestions && langSuggestions.length > 0 && (
                      <div
                        className="lang-suggestions visible"
                        id="subs-lang-suggestions"
                      >
                        {langSuggestions.slice(0, 8).map((entry) => (
                          <div
                            key={entry.code}
                            className="lang-suggestion-item"
                            onClick={() => {
                              setSubsLang(entry.code);
                              setShowLangSuggestions(false);
                            }}
                          >
                            {`${entry.countryName} - ${entry.languageName} - ${entry.code}`}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Codecs settings */}
                <div
                  className="option-group codecs-group"
                  style={{ alignItems: "flex-end" }}
                >
                  <span className="option-label">
                    {t("downloader.options.codecs")}
                  </span>
                  {mode === "video" && (
                    <div className="form-row">
                      <span className="toggle-text">
                        {t("common.videoCodec")}
                      </span>
                      <CustomSelect
                        options={downloaderVideoCodecOptions}
                        value={displayedVideoCodec}
                        onChange={(val) => {
                          setVideoCodec(val);
                          clearActivePreset();
                        }}
                        width="115px"
                      />
                    </div>
                  )}
                  <div
                    className={`form-row audio-codec-row ${showAudioCodec ? "visible" : ""}`}
                    aria-hidden={!showAudioCodec}
                  >
                    <span className="toggle-text">
                      {t("common.audioCodec")}
                    </span>
                    <CustomSelect
                      options={downloaderAudioCodecOptions}
                      value={displayedAudioCodec}
                      disabled={!showAudioCodec}
                      onChange={(val) => {
                        setAudioCodec(val);
                        clearActivePreset();
                      }}
                      width="115px"
                    />
                  </div>
                </div>
              </div>

              <section
                key={`${metadata?.webpage_url || "properties"}-${isDashboardVisible}`}
                className="downloader-properties fade-in"
              >
                <h3>{t("downloader.options.properties")}</h3>
                {mode === "video" && (
                  <label className="downloader-property-field">
                    <span>{t("common.videoBitrate")}</span>
                    <input
                      className="custom-input"
                      type="text"
                      inputMode="numeric"
                      value={videoBitrate}
                      onChange={(e) => {
                        setVideoBitrate(
                          sanitizeBitrateInput(e.target.value, 100000),
                        );
                        clearActivePreset();
                      }}
                      placeholder={t("common.auto")}
                    />
                  </label>
                )}
                {mode === "video" && (
                  <label className="downloader-property-field">
                    <span>{t("common.fps")}</span>
                    <CustomSelect
                      options={[
                        { value: "", label: t("common.auto") },
                        { value: "60", label: "60" },
                        { value: "30", label: "30" },
                        { value: "24", label: "24" },
                      ]}
                      value={videoFps}
                      onChange={(value) => {
                        setVideoFps(value);
                        clearActivePreset();
                      }}
                    />
                  </label>
                )}
                {showAudioCodec && (
                  <label className="downloader-property-field">
                    <span>{t("common.audioSampleRate")}</span>
                    <CustomSelect
                      options={[
                        { value: "", label: t("common.auto") },
                        { value: "32000", label: "32000" },
                        { value: "44100", label: "44100" },
                        { value: "48000", label: "48000" },
                        { value: "96000", label: "96000" },
                      ]}
                      value={audioSampleRate}
                      onChange={(value) => {
                        setAudioSampleRate(value);
                        clearActivePreset();
                      }}
                    />
                  </label>
                )}
                {showAudioCodec && (
                  <label className="downloader-property-field">
                    <span>{t("common.audioBitrate")}</span>
                    <input
                      className="custom-input"
                      type="text"
                      inputMode="numeric"
                      value={audioBitrate}
                      onChange={(e) => {
                        setAudioBitrate(
                          sanitizeBitrateInput(e.target.value, 1000),
                        );
                        clearActivePreset();
                      }}
                      placeholder={t("common.auto")}
                    />
                  </label>
                )}
              </section>

              {/* Action Footer */}
              <div className="action-footer fade-in">
                <button
                  id="download-btn"
                  className={`big-action-btn ${isValid ? "ready" : ""}`}
                  disabled={!isValid}
                  onClick={handleDownload}
                >
                  <svg
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <use href={ICON_ASSETS["download-arrow"]} />
                  </svg>
                  <span>{t("downloader.actions.download")}</span>
                </button>
                <button
                  id="queue-btn"
                  className={`big-action-btn ${isValid ? "ready" : ""}`}
                  disabled={!isValid}
                  onClick={handleAddToQueue}
                >
                  <svg
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <use href={ICON_ASSETS["add-to-queue"]} />
                  </svg>
                  <span>{t("common.addToQueue")}</span>
                </button>
              </div>
            </>
          )}
        </div>

        <SearchResults
          entries={searchResults}
          isVisible={isSearchMode}
          isExiting={searchExiting}
          isAnalyzing={isAnalyzing}
          pendingMetadataUrl={pendingMetadataUrl}
          resolveResultUrl={resolveResultUrl}
          onSelect={handleSelectSearchResult}
        />
      </div>
    </div>
  );
};

export default Downloader;
