// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { deviceID, request } from "./api.js";
import {
  AIDJ_AUDIO_APPVER,
  AIDJ_AUDIO_UA,
  AIDJ_EAPI,
  DOUHUA_NAME,
  DOUHUA_TIMBRE_KEY,
  EAPI_KEY,
} from "./constants.js";
import type { ApiStatus } from "./service-types.js";
import { load, requireAccount, session, watchSession } from "./session.js";
import type { Params } from "./types.js";
import { fail } from "./utils.js";
import { encodeFields } from "./weapi.js";

const DOUHUA_TIMBRE_CACHE_MS = 15 * 60 * 1000;
const AIDJ_INTRO_BATCH_SIZE = 8;
const ALLOWED_AUDIO_HOSTS = ["music.126.net", "music.163.com"];

const MSG_AUTH = "请先登录网易云账号，再开启私人DJ";
const MSG_TIMBRE_UNAVAILABLE = "网易云暂时未能提供音色列表，请稍后重试";
const MSG_NO_DOUHUA = "当前未提供豆花音色，不会用其他音色替代";
const MSG_AMBIGUOUS_DOUHUA = "网易云返回的豆花音色不明确，本次不会播放";
const MSG_TIMBRE_CHANGED = "网易云的豆花音色标识已变化，本次不会播放其他声音";
const MSG_UNAVAILABLE = "网易云暂时未能返回私人DJ内容，请检查网络或稍后重试";

export interface DJIntroClip {
  audioUrl: string;
  durationMs: number;
  gainDb: number;
}

export interface DJIntroResult {
  audioUrl: string;
  voice: string;
  durationMs: number;
  gainDb: number;
  clips: DJIntroClip[];
}

interface TimbreOption {
  name?: string;
  timbreKey?: string;
  defaultAudio?: boolean;
}

interface TimbreResponse {
  data?: {
    timbreOptionsInfos?: TimbreOption[];
  };
}

interface AudioSegment {
  audioUrl?: string;
  timbreKey?: string;
  duration?: number | string;
  gain?: number | string;
}

interface AudioMappingEntry {
  type?: string;
  value?: {
    audioList?: AudioSegment[];
  };
}

interface AudioRcmdResponse {
  data?: {
    audioMapping?: Record<string, AudioMappingEntry | null>;
  };
}

let timbreCache: { epoch: number; musicU: string; until: number } | null = null;

watchSession(() => {
  timbreCache = null;
});

function validAudioURL(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value || value !== raw) return null;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    if (ch <= 0x20 || ch === 0x7f || ch === 0x5c) return null;
  }
  if (/^http:\/\//i.test(value)) value = "https://" + value.slice(7);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || !ALLOWED_AUDIO_HOSTS.some((base) => host === base || host.endsWith("." + base)))
    return null;
  return value;
}

function parseDurationMs(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 1000);
}

function parseGainDb(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isFinite(n) ? n : 0;
}

async function eapiAndroid<T>(path: string, data: Params = {}): Promise<ApiStatus & T> {
  requireAccount();
  const cookies = load("cookies", {});
  const header: Record<string, string> = {
    osver: "14",
    deviceId: deviceID(),
    os: "android",
    appver: AIDJ_AUDIO_APPVER,
    versioncode: "140",
    mobilename: "",
    buildver: String(Math.floor(Date.now() / 1000)),
    resolution: "1920x1080",
    channel: "netease",
    requestId: `${Date.now()}_${String(Math.floor(Math.random() * 1000)).padStart(4, "0")}`,
    __csrf: cookies.__csrf || "",
  };
  for (const key of ["MUSIC_U", "NMTID"]) if (cookies[key]) header[key] = cookies[key];
  const text = encodeFields({ ...data, header, e_r: false });
  const digest = host.crypto.md5(`nobody${path}use${text}md5forencrypt`);
  const plain = `${path}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  const params = host.crypto.aesEcbEncrypt(EAPI_KEY, plain).toUpperCase();
  return request<ApiStatus & T>(
    AIDJ_EAPI + path.replace(/^\/api\//, "/eapi/"),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": AIDJ_AUDIO_UA,
        Cookie: Object.entries(header)
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
          .join("; "),
      },
      body: new URLSearchParams({ params }).toString(),
    },
    session.epoch,
    15000,
  );
}

function verifyTimbrePayload(res: ApiStatus & TimbreResponse): string {
  const code = Number(res?.code);
  if ([301, 302, 401, 403].includes(code)) throw fail("signIn", MSG_AUTH);
  if (code !== 200) throw fail("unavailable", MSG_TIMBRE_UNAVAILABLE, true);
  const options = res.data?.timbreOptionsInfos;
  if (!Array.isArray(options)) throw fail("unavailable", MSG_TIMBRE_UNAVAILABLE, true);

  let match = "";
  let found = false;
  for (const option of options) {
    if ((option?.name || "").trim() !== DOUHUA_NAME) continue;
    const key = (option?.timbreKey || "").trim();
    if (found || !key) throw fail("refused", MSG_AMBIGUOUS_DOUHUA);
    match = key;
    found = true;
  }
  if (!found) throw fail("refused", MSG_NO_DOUHUA);
  if (match !== DOUHUA_TIMBRE_KEY) throw fail("refused", MSG_TIMBRE_CHANGED);
  return match;
}

async function ensureDouhuaTimbre(force: boolean): Promise<string> {
  requireAccount();
  const musicU = (load("cookies", {}).MUSIC_U || "").trim();
  if (!musicU) throw fail("signIn", MSG_AUTH);
  const now = Date.now();
  if (
    !force &&
    timbreCache &&
    timbreCache.epoch === session.epoch &&
    timbreCache.musicU === musicU &&
    now < timbreCache.until
  ) {
    return DOUHUA_TIMBRE_KEY;
  }
  const epoch = session.epoch;
  const res = await eapiAndroid<TimbreResponse>("/api/aidj/audio/timbre/get", {});
  const key = verifyTimbrePayload(res);
  if (epoch === session.epoch) {
    timbreCache = { epoch, musicU, until: Date.now() + DOUHUA_TIMBRE_CACHE_MS };
  }
  return key;
}

function parseAudioMapping(res: ApiStatus & AudioRcmdResponse): Record<string, DJIntroResult> {
  const code = Number(res?.code);
  if ([301, 302, 401, 403].includes(code)) throw fail("signIn", MSG_AUTH);
  if (code !== 200) throw fail("unavailable", MSG_UNAVAILABLE, true);
  const mapping = res.data?.audioMapping;
  const out: Record<string, DJIntroResult> = {};
  if (!mapping || typeof mapping !== "object") return out;

  for (const [rawId, entry] of Object.entries(mapping)) {
    const songId = rawId.trim();
    if (!/^[1-9]\d*$/.test(songId)) continue;
    if (!entry || entry.type !== "audio" || !Array.isArray(entry.value?.audioList)) continue;
    const segs = entry.value.audioList;
    if (!segs.length) continue;

    const clips: DJIntroClip[] = [];
    let totalMs = 0;
    let valid = true;
    for (const seg of segs) {
      if ((seg?.timbreKey || "").trim() !== DOUHUA_TIMBRE_KEY) {
        valid = false;
        break;
      }
      const audioUrl = validAudioURL(seg?.audioUrl);
      if (!audioUrl) {
        valid = false;
        break;
      }
      const durationMs = parseDurationMs(seg?.duration);
      const gainDb = parseGainDb(seg?.gain);
      clips.push({ audioUrl, durationMs, gainDb });
      totalMs += durationMs;
    }
    if (!valid || !clips.length) continue;
    out[songId] = {
      audioUrl: clips[0].audioUrl,
      voice: DOUHUA_TIMBRE_KEY,
      durationMs: totalMs,
      gainDb: clips[0].gainDb,
      clips,
    };
  }
  return out;
}

export const companion = {
  async verify() {
    await ensureDouhuaTimbre(true);
    return { voice: DOUHUA_TIMBRE_KEY, name: DOUHUA_NAME };
  },
  async intros({ ids = [] }: { ids?: string[] } = {}) {
    requireAccount();
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of ids) {
      const id = String(raw).trim();
      if (!/^[1-9]\d*$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      unique.push(id);
    }
    if (!unique.length) return {};

    const key = await ensureDouhuaTimbre(false);
    const merged: Record<string, DJIntroResult> = {};
    for (let i = 0; i < unique.length; i += AIDJ_INTRO_BATCH_SIZE) {
      const chunk = unique.slice(i, i + AIDJ_INTRO_BATCH_SIZE);
      const extInfo = JSON.stringify({
        noAidjToAidj: false,
        lastRequestTimestamp: Date.now() - 10 * 60 * 1000,
        listenedTs: true,
        fmMode: "DEFAULT",
      });
      const res = await eapiAndroid<AudioRcmdResponse>("/api/aidj/audio/rcmd/info", {
        songIds: chunk.join(","),
        timbreKey: key,
        extInfo,
      });
      Object.assign(merged, parseAudioMapping(res));
    }
    return merged;
  },
};
