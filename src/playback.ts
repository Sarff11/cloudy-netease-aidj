// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import { eapi, web } from "./api.js";
import { LEVELS, SITE, UA } from "./constants.js";
import { trackIdentity } from "./models.js";
import type { ServiceLyrics, ServiceStream } from "./service-types.js";
import type { ByID, LyricLine, LyricWord } from "./types.js";
import { fail, https, tr } from "./utils.js";

import { accountNow } from "./session.js";
export function timedTranslations(text: string) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)];
    const last = tags.at(-1);
    if (!last) continue;
    const words = raw.slice(last.index! + last[0].length).trim();
    if (words)
      for (const tag of tags)
        out.push({
          start:
            Number(tag[1]) * 60000 +
            Number(tag[2]) * 1000 +
            Number(((tag[3] || "") + "000").slice(0, 3)),
          text: words,
        });
  }
  return out.sort((a, b) => a.start - b.start);
}

export function parseYRC(text: string, translation: string, lrc = "") {
  const lines: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const timing = /^\[(\d+),(\d+)\]/.exec(raw);
    if (!timing) continue;
    const words: LyricWord[] = [];
    for (const m of raw.slice(timing[0].length).matchAll(/\((\d+),(\d+),\d+\)([^(]*)/g)) {
      if (!m[3].trim()) {
        if (words.length) words[words.length - 1].text += " ";
      } else words.push({ start: Number(m[1]), end: Number(m[1]) + Number(m[2]), text: m[3] });
    }
    const lyric = words
      .map((w) => w.text)
      .join("")
      .trim();
    if (lyric)
      lines.push({
        start: Number(timing[1]),
        end: Number(timing[1]) + Number(timing[2]),
        text: lyric,
        words,
      });
  }
  lines.sort((a, b) => a.start - b.start);

  const plain = timedTranslations(lrc);
  if (!lines.length && text)
    plain.forEach((l, i) =>
      lines.push({
        ...l,
        end: Math.min(l.start + 6000, plain[i + 1]?.start ?? Infinity),
        words: [],
      }),
    );

  for (const t of timedTranslations(translation)) {
    let best = null,
      gap = 1500;
    for (const line of lines) {
      const distance = Math.abs(line.start - t.start);
      if (distance < gap) {
        best = line;
        gap = distance;
      }
    }
    if (best && !best.translation) best.translation = t.text;
  }

  for (const t of timedTranslations(translation)) {
    if (lines.some((l) => l.translation === t.text && Math.abs(l.start - t.start) < 1500)) continue;
    const near = plain
      .filter((l) => Math.abs(l.start - t.start) < 1500)
      .sort((a, b) => Math.abs(a.start - t.start) - Math.abs(b.start - t.start))[0];
    if (!near) continue;
    const norm = (s: string) => s.toLowerCase().replace(/[sp{P}]/gu, "");
    const match = lines
      .filter((l) => !l.translation && norm(l.text) === norm(near.text))
      .sort((a, b) => Math.abs(a.start - near.start) - Math.abs(b.start - near.start))[0];
    if (match) match.translation = t.text;
  }
  return lines;
}

export async function lyrics({ id: value }: ByID) {
  const identity = trackIdentity(value);
  if (identity.program) return build("");
  const base = await web<ServiceLyrics>("/api/song/lyric", {
    id: identity.audio,
    lv: 1,
    tv: -1,
    rv: -1,
  });
  let words: ServiceLyrics = {};
  try {
    words = await eapi<ServiceLyrics>("/api/song/lyric/v1", {
      id: identity.audio,
      cp: false,
      tv: 0,
      lv: 0,
      rv: 0,
      kv: 0,
      yv: 0,
      ytv: 0,
      yrv: 0,
    });
  } catch {
    /* Plain LRC remains usable when word timings are unavailable. */
  }

  const lrc = base.lrc?.lyric || words.lrc?.lyric || "",
    yrc = words.yrc?.lyric || "";
  if (!yrc && placeholder(lrc)) return cloudLyrics({ id: identity.audio }).catch(() => build(""));
  return build(
    lrc,
    yrc,
    (yrc && words.ytlrc?.lyric) || base.tlyric?.lyric || words.tlyric?.lyric || "",
    (yrc && words.yromlrc?.lyric) || base.romalrc?.lyric || words.romalrc?.lyric || "",
  );
}
function placeholder(lrc: string) {
  return !lrc
    .replace(/^(?:\s*\[[^\]\n]*\])+/gm, "")
    .trim()
    .replace(/^暂无歌词$/, "");
}
function build(lrc: string, yrc = "", translation = "", roman = "") {
  return { lrc, translation, roman, lines: yrc ? parseYRC(yrc, translation, lrc) : undefined };
}
export async function cloudLyrics({ id }: ByID) {
  const me = accountNow();
  if (!me) return build("");
  const r = await eapi<{ lrc?: string; krc?: string }>(
    "/api/cloud/lyric/get",
    { userId: me.id, songId: trackIdentity(id).audio, lv: -1, kv: -1 },
    [0, 200],
  );
  const yrc = (r.krc || "")
    .split("\n")
    .map((line) => {
      const start = /^\[(\d+),/.exec(line.trim())?.[1];
      return line
        .trim()
        .replace(
          /<(\d+),(\d+),\d+>/g,
          (_, offset, duration) => "(" + (Number(start) + Number(offset)) + "," + duration + ",0)",
        );
    })
    .join("\n");
  return build(placeholder(r.lrc || "") ? "" : r.lrc!, yrc);
}
function lossless(level: string) {
  return ["lossless", "hires", "jymaster"].includes(level);
}
async function address(audio: string, level: string) {
  const path = "/api/song/enhance/player/url/v1",
    params = { ids: "[" + audio + "]", level, encodeType: lossless(level) ? "flac" : "mp3" };
  type Result = { data?: ServiceStream[] };
  let item: ServiceStream | undefined;
  try {
    item = (await eapi<Result>(path, params, [0, 200])).data?.[0];
  } catch (e) {
    if (!(e instanceof Error && "code" in e && e.message.includes(path))) throw e;
  }
  if (!item?.url?.trim() && item?.freeTrialInfo == null && [0, 200].includes(item?.code || 0))
    item = (await web<Result>(path, params)).data?.[0];
  if (!item?.url?.trim() || item.freeTrialInfo != null) throw fail("unavailable", "not available");
  const type = item.type?.trim().toLowerCase() || params.encodeType;
  if (
    !["mp3", "flac", "wav"].includes(type) &&
    (lossless(level) || !["m4a", "aac", "wma"].includes(type))
  )
    throw fail("unsupported", tr("Unsupported audio format: {type}", { type }));
  const url = new URL(item.url);
  if (!/^https?:$/.test(url.protocol)) throw fail("unavailable", "not available");
  return {
    url: /^(\d+\.){3}\d+$|^\[/.test(url.hostname) ? item.url : https(item.url),
    type,
    quality: item.level && LEVELS.includes(item.level) ? item.level : level,
    size: item.size || 0,
    gain: Number(item.gain) || 0,
    peak: Number(item.peak) || 0,
    headers: { "User-Agent": UA, Referer: SITE + "/" },
  };
}
export async function stream({ id, quality = "standard" }: ByID & { quality?: string }) {
  const { audio } = trackIdentity(id),
    level = host.setting("quality") || (quality === "high" ? "exhigh" : quality);
  if (!LEVELS.includes(level)) throw fail("setup", tr("Invalid quality setting"));
  try {
    return await address(audio, level);
  } catch (e) {
    if (lossless(level) && e instanceof Error && "code" in e && e.code === "unsupported")
      return address(audio, "exhigh").catch(() => {
        throw e;
      });
    throw e;
  }
}
