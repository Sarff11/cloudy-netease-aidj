// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { eapi, web } from "./api.js";
import { UA } from "./constants.js";
import { toAlbum, toComment, toPlaylist } from "./models.js";
import type {
  ServiceAlbum,
  ServiceComment,
  ServicePlaylist,
  ServiceSong,
} from "./service-types.js";
import { requireAccount } from "./session.js";
import { hydrate } from "./tracks.js";
import type { ByID, ID } from "./types.js";
import { fail, https, id, offsetOf, refused, signalOf } from "./utils.js";

export type ResolvedLinkKind =
  "track" | "playlist" | "album" | "artist" | "show" | "episode" | "user";

export interface ResolvedLink {
  kind: ResolvedLinkKind;
  id: string;
  url: string;
}

export type CommentSort = "recommend" | "hot" | "latest";

export interface ListeningCount {
  count: number;
  text: string;
}

export interface TrackMV {
  mvId: string;
  title: string;
  artist: string;
  coverUrl: string;
  url: string;
  quality: number;
  duration: number;
}

const SORT_TYPES: Record<CommentSort, number> = {
  recommend: 1,
  hot: 2,
  latest: 3,
};

const NEW_SONG_AREAS = new Set([0, 7, 96, 8, 16]);
const NEW_ALBUM_AREAS = new Set(["ALL", "ZH", "EA", "JP", "KR"]);
const MV_QUALITIES = [1080, 720, 480, 240] as const;
const MAX_REDIRECT_HOPS = 4;
const REDIRECT_TIMEOUT_MS = 10_000;
const THREAD_PATTERN = /^[A-Z]_[A-Z0-9]+_\d+_[1-9]\d*$/;

const RESOURCE_ROUTES: Record<string, { kind: ResolvedLinkKind; path: string }> = {
  song: { kind: "track", path: "/song" },
  playlist: { kind: "playlist", path: "/playlist" },
  album: { kind: "album", path: "/album" },
  artist: { kind: "artist", path: "/artist" },
  djradio: { kind: "show", path: "/djradio" },
  radio: { kind: "show", path: "/djradio" },
  program: { kind: "episode", path: "/program" },
  dj: { kind: "episode", path: "/program" },
  "user/home": { kind: "user", path: "/user/home" },
  user: { kind: "user", path: "/user/home" },
};

function clampLimit(value: number | undefined, fallback: number, max = 100): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.trunc(value));
}

function safeHttpUrl(raw: unknown, upgradeNeteaseCdn = false): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value || value !== raw) return "";
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    if (ch <= 0x20 || ch === 0x7f || ch === 0x5c) return "";
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
  if (parsed.username || parsed.password || !parsed.hostname) return "";
  if (
    upgradeNeteaseCdn &&
    parsed.protocol === "http:" &&
    /(^|\.)music\.126\.net$/i.test(parsed.hostname)
  ) {
    return https(value);
  }
  return value;
}

function isNeteaseHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "music.163.com" || host === "y.music.163.com" || host.endsWith(".music.163.com");
}

function extractUrls(text: string): URL[] {
  const urls: URL[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>`（）【】「」《》，。；！？、]+/gi)) {
    const cleaned = match[0].replace(/[.,;:!?)\]]+$/, "");
    try {
      urls.push(new URL(cleaned));
    } catch {
      /* Ignore malformed URL-like tokens in share prose. */
    }
  }
  return urls;
}

function parseNeteaseResource(url: URL): ResolvedLink | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || !isNeteaseHost(url.hostname)) return null;

  let path = url.pathname;
  let search = url.search.replace(/^\?/, "");
  if (url.hash.startsWith("#/")) {
    const fragment = url.hash.slice(1);
    const q = fragment.indexOf("?");
    path = q >= 0 ? fragment.slice(0, q) : fragment;
    search = q >= 0 ? fragment.slice(q + 1) : "";
  }

  path = path.replace(/^\/m(?=\/)/i, "").replace(/\/+$/, "");
  const routeMatch =
    /^\/(song|playlist|album|artist|djradio|radio|program|dj|user\/home|user)(?:\/([1-9]\d*))?$/i.exec(
      path,
    );
  if (!routeMatch) return null;

  const entry = RESOURCE_ROUTES[routeMatch[1].toLowerCase()];
  if (!entry) return null;

  const queryId = new URLSearchParams(search).get("id");
  const rawId = queryId ?? routeMatch[2] ?? "";
  let validId: string;
  try {
    validId = id(rawId);
  } catch {
    return null;
  }

  return {
    kind: entry.kind,
    id: validId,
    url: `https://music.163.com${entry.path}?id=${validId}`,
  };
}

function isAllowedRedirectUrl(url: URL): boolean {
  return (
    url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443")
  );
}

async function resolveShortLink(
  initial: URL,
  callerSignal?: AbortSignal,
): Promise<ResolvedLink | null> {
  if (!isAllowedRedirectUrl(initial)) return null;
  if (initial.hostname.toLowerCase() !== "163cn.tv" || !/^\/[\w-]+\/?$/.test(initial.pathname)) {
    return null;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  callerSignal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, REDIRECT_TIMEOUT_MS);

  try {
    let current = initial;
    for (let hops = 0; hops < MAX_REDIRECT_HOPS; hops++) {
      if (callerSignal?.aborted || controller.signal.aborted) return null;
      const response = await fetch(current.href, {
        credentials: "omit",
        redirect: "manual",
        headers: { "User-Agent": UA },
        signal: controller.signal,
      });
      const location = response.headers.get("location");
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) return null;

      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return null;
      }
      if (!isAllowedRedirectUrl(next)) return null;
      if (isNeteaseHost(next.hostname)) return parseNeteaseResource(next);
      if (next.hostname.toLowerCase() !== "163cn.tv" || !/^\/[\w-]+\/?$/.test(next.pathname)) {
        return null;
      }
      current = next;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", abort);
  }
}

interface CatalogueResponse {
  categories?: Record<string, string>;
  sub?: { name?: string; category?: number | string }[];
}

interface HighQualityTagsResponse {
  tags?: { name?: string }[];
}

interface MvDetail {
  id?: ID;
  name?: string;
  artistName?: string;
  artists?: { name?: string }[];
  cover?: string;
  duration?: number;
  brs?: { br?: number | string }[] | Record<string, unknown>;
}

function mvCandidates(brs: MvDetail["brs"]): number[] {
  const available = new Set<number>();
  if (Array.isArray(brs)) {
    for (const item of brs) {
      const n = Number(item?.br);
      if (Number.isFinite(n) && n > 0) available.add(n);
    }
  } else if (brs && typeof brs === "object") {
    for (const [key, value] of Object.entries(brs)) {
      const n = Number(key);
      if (value && Number.isFinite(n) && n > 0) available.add(n);
    }
  }
  const matched = MV_QUALITIES.filter((q) => available.has(q));
  return matched.length ? [...matched] : [...MV_QUALITIES];
}

export const extras = {
  async similarSongs({ id: songId, limit = 20 }: ByID & { limit?: number }) {
    const sid = id(songId);
    const n = clampLimit(limit, 20, 100);
    const r = await eapi<{ songs?: ServiceSong[] }>("/api/v1/discovery/simiSong", {
      songid: sid,
      offset: 0,
      limit: n,
    });
    return hydrate((r.songs || []).slice(0, n));
  },

  async cloudMatch({ fileId, targetId }: { fileId: string; targetId: string }) {
    const me = requireAccount();
    const sid = id(fileId);
    const rawTarget = String(targetId).trim();
    const asid = rawTarget === "0" ? "0" : id(rawTarget);
    const r = await eapi<{
      matchSuccess?: boolean;
      status?: number;
      message?: string;
      msg?: string;
    }>("/api/cloud/user/song/match", {
      uid: me.id,
      songId: sid,
      adjustSongId: asid,
    }).catch((e) => refused(e, true));
    if (r.matchSuccess === false || (r.status !== undefined && Number(r.status) !== 200)) {
      throw fail("refused", r.message || r.msg || "Cloud match failed");
    }
    return { ok: true };
  },

  async resolveLink(args: { text: string }): Promise<ResolvedLink | null> {
    const text = typeof args?.text === "string" ? args.text.trim() : "";
    if (!text) return null;
    const urls = extractUrls(text);
    for (const url of urls) {
      if (isNeteaseHost(url.hostname)) {
        const parsed = parseNeteaseResource(url);
        if (parsed) return parsed;
      }
    }
    const shortUrl = urls.find((url) => url.hostname.toLowerCase() === "163cn.tv");
    if (!shortUrl) return null;
    return resolveShortLink(shortUrl, signalOf(args));
  },

  async sortedComments({
    thread,
    sort,
    pageNo = 1,
    pageSize = 20,
    cursor,
  }: {
    thread: string;
    sort: CommentSort;
    pageNo: number;
    pageSize: number;
    cursor?: string;
  }) {
    if (typeof thread !== "string" || !THREAD_PATTERN.test(thread)) {
      throw fail("unavailable", "Invalid thread ID");
    }
    const sortType = Object.prototype.hasOwnProperty.call(SORT_TYPES, sort) ? SORT_TYPES[sort] : 0;
    if (!sortType) throw fail("unavailable", "Invalid comment sort");
    const page = Number.isSafeInteger(pageNo) && pageNo >= 1 ? pageNo : 1;
    const size = clampLimit(pageSize, 20, 100);
    const reqCursor =
      cursor !== undefined && cursor !== ""
        ? cursor
        : sortType === 3
          ? "0"
          : String((page - 1) * size);
    const r = await eapi<{
      data?: {
        comments?: ServiceComment[];
        totalCount?: number;
        hasMore?: boolean;
        cursor?: string | number;
      };
      comments?: ServiceComment[];
      totalCount?: number;
      total?: number;
      hasMore?: boolean;
      more?: boolean;
      cursor?: string | number;
    }>("/api/comment/new", {
      threadId: thread,
      pageNo: page,
      pageSize: size,
      sortType,
      cursor: reqCursor,
    });
    const d = r.data ?? r;
    const comments = (d.comments || []).map(toComment);
    const total = Number(d.totalCount ?? r.total ?? 0) || 0;
    const more = !!(d.hasMore ?? r.more);
    const rawCursor =
      d.cursor !== undefined && d.cursor !== null && d.cursor !== ""
        ? String(d.cursor)
        : sortType === 3 && more && comments.length
          ? String(comments[comments.length - 1].time)
          : undefined;
    return {
      comments,
      total,
      more,
      ...(rawCursor !== undefined ? { cursor: rawCursor } : {}),
    };
  },

  async listeningCount({ id: songId }: ByID): Promise<ListeningCount> {
    const sid = id(songId);
    try {
      const r = await eapi<{
        data?: {
          count?: number | string;
          onlineCount?: number | string;
          text?: string;
          countDesc?: string;
        };
        count?: number | string;
        onlineCount?: number | string;
        text?: string;
        countDesc?: string;
      }>("/api/song/online/count", { songId: sid }, [0, 200]);
      const d = r.data ?? r;
      const rawCount = Number(d?.count ?? d?.onlineCount ?? 0);
      const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.trunc(rawCount) : 0;
      if (count <= 0) return { count: 0, text: "" };
      const rawText =
        typeof d?.text === "string"
          ? d.text.trim()
          : typeof d?.countDesc === "string"
            ? d.countDesc.trim()
            : "";
      return { count, text: rawText || `${count} 人正在听` };
    } catch {
      return { count: 0, text: "" };
    }
  },

  async newSongs({ area = 0, limit = 50 }: { area?: number; limit?: number } = {}) {
    if (!NEW_SONG_AREAS.has(area)) throw fail("unavailable", "Invalid new songs area");
    const n = clampLimit(limit, 50, 100);
    const r = await eapi<{ data?: ServiceSong[] }>("/api/v1/discovery/new/songs", {
      areaId: area,
      limit: n,
      total: true,
    });
    return hydrate((r.data || []).slice(0, n));
  },

  async newAlbums({
    area = "ALL",
    limit = 30,
    offset = 0,
  }: { area?: string; limit?: number; offset?: number } = {}) {
    const code = String(area || "ALL")
      .trim()
      .toUpperCase();
    if (!NEW_ALBUM_AREAS.has(code)) throw fail("unavailable", "Invalid new albums area");
    const n = clampLimit(limit, 30, 100);
    const off = offsetOf(offset);
    const r = await eapi<{ albums?: ServiceAlbum[]; total?: number; more?: boolean }>(
      "/api/album/new",
      { area: code, limit: n, offset: off, total: true },
    );
    const albums = (r.albums || []).map(toAlbum);
    const total = Number(r.total ?? albums.length) || 0;
    const more = r.more !== undefined ? !!r.more : albums.length > 0 && off + albums.length < total;
    return { albums, total, more };
  },

  async playlistTags() {
    const [catRes, hqRes] = await Promise.allSettled([
      web<CatalogueResponse>("/api/playlist/catalogue"),
      web<HighQualityTagsResponse>("/api/playlist/highquality/tags"),
    ]);
    if (catRes.status === "rejected" && hqRes.status === "rejected") throw catRes.reason;

    const categories: { name: string; tags: string[] }[] = [];
    if (catRes.status === "fulfilled") {
      const grouped = new Map<string, string[]>();
      const seen = new Map<string, Set<string>>();
      const names = catRes.value.categories || {};
      const keys = Object.keys(names).sort((a, b) => Number(a) - Number(b));
      for (const k of keys) {
        if (names[k]?.trim()) {
          grouped.set(k, []);
          seen.set(k, new Set());
        }
      }
      for (const sub of catRes.value.sub || []) {
        const key = String(sub?.category ?? "");
        const tag = sub?.name?.trim() || "";
        const bucket = grouped.get(key);
        const set = seen.get(key);
        if (bucket && set && tag && !set.has(tag)) {
          set.add(tag);
          bucket.push(tag);
        }
      }
      for (const k of keys) {
        const name = names[k]?.trim();
        const tags = grouped.get(k);
        if (name && tags?.length) categories.push({ name, tags });
      }
    }

    const highQualityTags: string[] = [];
    if (hqRes.status === "fulfilled") {
      const seenHq = new Set<string>();
      for (const item of hqRes.value.tags || []) {
        const name = item?.name?.trim() || "";
        if (name && !seenHq.has(name)) {
          seenHq.add(name);
          highQualityTags.push(name);
        }
      }
    }

    return { categories, highQualityTags };
  },

  async highQualityByTag({
    tag = "全部",
    limit = 30,
    before = 0,
  }: { tag?: string; limit?: number; before?: number } = {}) {
    const cat = String(tag ?? "").trim() || "全部";
    const n = clampLimit(limit, 30, 100);
    const lasttime =
      before !== undefined && Number.isFinite(before) && before > 0 ? Math.trunc(before) : 0;
    const r = await web<{ playlists?: ServicePlaylist[]; more?: boolean; lasttime?: number }>(
      "/api/playlist/highquality/list",
      { cat, limit: n, lasttime },
    );
    return {
      playlists: (r.playlists || []).map(toPlaylist),
      more: !!r.more,
      lastTime: Number(r.lasttime) || 0,
    };
  },

  async mvUrl({ id: songId }: ByID): Promise<TrackMV | null> {
    const sid = id(songId);
    const detail = await eapi<{ songs?: (ServiceSong & { mv?: ID })[] }>("/api/v3/song/detail", {
      c: '[{"id":' + sid + "}]",
    });
    const rawMv = detail.songs?.[0]?.mv;
    if (rawMv === undefined || rawMv === null || String(rawMv) === "0" || String(rawMv) === "") {
      return null;
    }
    let mvId: string;
    try {
      mvId = id(rawMv);
    } catch {
      return null;
    }

    const mvRes = await eapi<{ data?: MvDetail }>("/api/v1/mv/detail", { id: mvId });
    const d = mvRes.data;
    if (!d) return null;

    const title = (d.name || "").trim();
    const artist =
      (d.artistName || "").trim() ||
      (d.artists || [])
        .map((a) => (a.name || "").trim())
        .filter(Boolean)
        .join(" / ");
    const coverUrl = safeHttpUrl(d.cover || "", true);
    const duration = Number(d.duration) > 0 ? Number(d.duration) : 0;

    for (const br of mvCandidates(d.brs)) {
      try {
        const res = await eapi<{ data?: { url?: string; r?: number } }>(
          "/api/song/enhance/play/mv/url",
          { id: mvId, r: br },
          [0, 200],
        );
        const url = safeHttpUrl(res.data?.url || "", true);
        if (url) {
          const quality = Number(res.data?.r) > 0 ? Number(res.data?.r) : br;
          return { mvId, title, artist, coverUrl, url, quality, duration };
        }
      } catch {
        /* Try the next lower resolution when a quality is unavailable. */
      }
    }
    return null;
  },
};
