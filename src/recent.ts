// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import { eapi } from "./api.js";
import type { ServiceSong } from "./service-types.js";
import { accountNow, load, session, save } from "./session.js";
import { hydrate } from "./tracks.js";
import type { ByID, Track } from "./types.js";
import { tr } from "./utils.js";
import { social } from "./activity.js";
export async function recent() {
  return (await social.plays({ limit: 100 })).map((p) => p.track);
}
export async function recentTracks(limit: number) {
  const generation = session.epoch;
  const local = load("recent", []).slice(0, limit);
  if (!accountNow()) return local;
  const result = await eapi<{ data?: { list?: { data: ServiceSong }[] } }>(
    "/api/play-record/song/list",
    { limit },
  );
  if (generation !== session.epoch) throw new Error(tr("The account changed. Reload this page."));
  const remote = await hydrate((result.data?.list || []).slice(0, limit).map((row) => row.data));
  if (generation !== session.epoch) throw new Error(tr("The account changed. Reload this page."));
  return [...local, ...remote]
    .filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)
    .slice(0, limit);
}

export async function played(_args: ByID) {}

export function rememberTrack(track: Track) {
  save("recent", [track, ...load("recent", []).filter((t) => t.id !== track.id)].slice(0, 100));
}
