// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { web, eapi, parseResponse } from "./api.js";
import { toAlbum, toArtist, toPlaylist, toTrack, userInfo } from "./models.js";
import { hydrate } from "./tracks.js";
import { id, date } from "./utils.js";
import { session } from "./session.js";
import type {
  ServiceUser,
  ServiceSong,
  ServiceArtist,
  ServiceAlbum,
  ServicePlaylist,
} from "./service-types.js";
import type { ByID } from "./types.js";
export { scrobble } from "./ncbl.js";
type User = { user: string };
type Event = {
  id: string;
  eventTime: number;
  user: ServiceUser;
  pics?: { squareUrl: string }[];
  info?: { likedCount: number; commentCount: number; shareCount: number };
  json: string;
};
type Content = {
  msg?: string;
  song?: ServiceSong;
  album?: ServiceAlbum;
  artist?: ServiceArtist;
  playlist?: ServicePlaylist;
  video?: unknown;
  mv?: unknown;
  event?: { user?: ServiceUser; json: string };
};
function decode(s: string): Content {
  try {
    return (parseResponse(s) as Content) || {};
  } catch {
    return {};
  }
}
function event(e: Event) {
  const c = decode(e.json),
    name = c.event?.user?.nickname,
    msg = c.event && decode(c.event.json).msg;
  return {
    id: e.id,
    time: e.eventTime,
    user: userInfo(e.user),
    pictures: e.pics?.map((p) => p.squareUrl),
    likes: e.info?.likedCount,
    comments: e.info?.commentCount,
    shares: e.info?.shareCount,
    text: c.msg,
    video: c.video != null || c.mv != null,
    forwarded: msg && name ? name + "：" + msg : msg,
    track:
      c.song?.id && c.song.id !== "0"
        ? toTrack({
            id: c.song.id,
            name: c.song.name,
            artists: c.song.artists,
            album: c.song.album,
            duration: c.song.duration,
          })
        : undefined,
    album: c.album ? toAlbum(c.album) : undefined,
    artist: c.artist ? toArtist(c.artist) : undefined,
    playlist: c.playlist ? toPlaylist(c.playlist) : undefined,
  };
}
type Row = { data: ServiceSong; playTime: number; multiTerminalInfo?: { os: string } };
export const social = {
  async user({ id: key }: ByID) {
    return userInfo(
      (await web<{ profile: ServiceUser }>("/api/v1/user/detail/" + id(key))).profile,
    );
  },
  async events({ user, limit, before }: User & { limit: number; before: number }) {
    const r = await web<{ events: Event[]; lasttime: number; more: boolean }>(
      "/api/event/get/" + id(user),
      { time: before, limit, getcounts: true, total: false },
    );
    return { events: r.events?.map(event), last: r.lasttime, more: r.more };
  },
  async ranking({ user }: User) {
    const rows =
      (
        await web<{ allData: { playCount: number; score: number; song: ServiceSong }[] }>(
          "/api/v1/play/record",
          { uid: user, type: 0 },
          "POST",
        )
      ).allData || [];
    const tracks = await hydrate(rows.map((r) => r.song));
    return rows.map((r, i) => ({ track: tracks[i], plays: r.playCount, score: r.score }));
  },
  async listenTotal({ user }: User) {
    const r = await web<{ listenSongs: number; createDays: number }>(
      "/api/v1/user/detail/" + id(user),
    );
    return { songs: r.listenSongs || 0, days: r.createDays || 0 };
  },
  async plays({ limit }: { limit: number }) {
    const rows =
      (await eapi<{ data: { list: Row[] } }>("/api/play-record/song/list", { limit })).data?.list ||
      [];
    const tracks = await hydrate(rows.map((r) => r.data));
    return rows.map((r, i) => ({
      track: tracks[i],
      at: r.playTime,
      device: r.multiTerminalInfo?.os,
    }));
  },
};
type Listen = {
  songId: string;
  playTime: number;
  deviceName: string;
  deviceId: string;
  osIcon: string;
  effective: boolean;
  songData?: ServiceSong;
};
type Week = {
  startTime: number;
  listenTimeDistributionBlock?: { durationDetails: { period: string; duration: number }[] };
};
export const listening = {
  async listens({ cursor, size }: { cursor: string; size: number }) {
    const { data: d } = await eapi<{
      data: { records: Listen[]; page?: { cursor: string; more: boolean } };
    }>("/api/realtime/song/play/record/history/list", {
      page: JSON.stringify({ cursor, size }),
      songId: 0,
      artistId: 0,
      filterStartTime: "",
    });
    return {
      listens: (d.records || []).map((r) => ({
        track: toTrack({
          ...r.songData,
          id: r.songData?.id && r.songData.id !== "0" ? r.songData.id : r.songId,
        }),
        at: r.playTime * 1000,
        device: r.deviceName,
        deviceId: r.deviceId,
        kind: r.osIcon?.includes("dba964f324f933a592d1d98f1cf6fb13")
          ? "phone"
          : r.osIcon?.includes("30d995cdaf79a559770434df5d8b56aa")
            ? "pc"
            : "",
        effective: r.effective,
      })),
      next: d.page?.more && /^-?\d+$/.test(d.page.cursor) ? String(d.page.cursor) : "",
    };
  },
  async weekMinutes({ start, current }: { start: number; current: boolean }) {
    const day = 86400000;
    const { data: d } = await eapi<{ data: Week }>(
      "/api/content/activity/listen/data/" + (current ? "realtime/" : "") + "report",
      current ? { type: "week" } : { type: "week", endTime: start + 6 * day },
    );
    const block = d?.listenTimeDistributionBlock,
      ok = !!block && d.startTime === start;
    return {
      days: Array.from({ length: 7 }, (_, i) =>
        ok
          ? block.durationDetails?.find((x) => x.period === date(start + i * day))?.duration || 0
          : 0,
      ),
      ok,
    };
  },
};
type FileSong = {
  simpleSong?: ServiceSong;
  songId: string;
  songName: string;
  fileName: string;
  artist: string;
  album: string;
};
function uploaded(f: FileSong) {
  const t = f.simpleSong,
    key = t?.id && t.id !== "0" ? t.id : f.songId;
  return toTrack(
    {
      ...t,
      id: key,
      name: t?.name || f.songName || f.fileName,
      ar: t?.ar?.[0]?.name ? t.ar : f.artist ? [{ name: f.artist }] : [],
      al: { ...t?.al, name: t?.al?.name || f.album },
    },
    { id: key, pl: Math.max(320000, t?.privilege?.pl || 0), cs: true, st: 0 },
  );
}
export const drive = {
  async list() {
    const tracks = [],
      epoch = session.epoch;
    for (let offset = 0; ; offset += 200) {
      const r = await web<{ data: FileSong[]; hasMore: boolean; size: string; maxSize: string }>(
        "/api/v1/cloud/get",
        { limit: 200, offset },
      );
      if (epoch !== session.epoch) throw Error("Account changed");
      tracks.push(...(r.data || []).map(uploaded));
      if (!r.hasMore || !r.data?.length)
        return { tracks, used: Number(r.size) || 0, max: Number(r.maxSize) || 0 };
    }
  },
  async delete({ ids }: { ids: string[] }) {
    if (!ids.length) return [];
    const r = await eapi<{ succIds?: string[]; failIds?: string[] }>("/api/cloud/del", {
      songIds: "[" + ids.map(id).join() + "]",
    });
    return r.succIds ?? (r.failIds?.length ? [] : ids);
  },
};
