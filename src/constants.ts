// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

export const SITE = "https://music.163.com";

export const EAPI = "https://interfacepc.music.163.com";

export const EAPI_KEY = "e82ckenh8dichen8";

export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

export const EAPI_UA =
  "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.1.17.204416";

// NetEase folds the replies to a comment under it, and counts them, for its
// phone clients alone: the others get them as comments of the thread. It turns
// away versions it finds too old.
export const PHONE = { os: "android", appver: "9.1.65" };

export const PAGE = 50;

export const ARTIST_PAGE = 100;

export const LEVELS = [
  "standard",
  "higher",
  "exhigh",
  "lossless",
  "hires",
  "jyeffect",
  "sky",
  "jymaster",
];

// Everything that tracks NetEase's Android client for the Private DJ
// companion lives here: if NetEase changes the protocol, update this object.
export const AIDJ_CONFIG = {
  eapiBase: "https://interface3.music.163.com",
  timbrePath: "/api/aidj/audio/timbre/get",
  rcmdPath: "/api/aidj/audio/rcmd/info",
  appVer: "9.3.50",
  os: "android",
  osVer: "14",
  versionCode: "140",
  mobileName: "",
  resolution: "1920x1080",
  channel: "netease",
  userAgent: "NeteaseMusic/9.3.50(Android 14)",
  timbreName: "豆花",
  timbreKey: "F793-C2",
  timbreCacheMs: 15 * 60 * 1000,
  batchSize: 8,
  lastRequestOffsetMs: 30 * 60 * 1000,
  requestTimeoutMs: 15_000,
  allowedAudioHosts: ["music.126.net", "music.163.com"] as readonly string[],
} as const;

export const AIDJ_EAPI = AIDJ_CONFIG.eapiBase;

export const AIDJ_AUDIO_APPVER = AIDJ_CONFIG.appVer;

export const AIDJ_AUDIO_UA = AIDJ_CONFIG.userAgent;

export const DOUHUA_TIMBRE_KEY = AIDJ_CONFIG.timbreKey;

export const DOUHUA_NAME = AIDJ_CONFIG.timbreName;
