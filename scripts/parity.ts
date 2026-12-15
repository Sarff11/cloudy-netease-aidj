// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { harness } from "../tests/harness.ts";

type Fixture = {
  path: string;
  body: unknown;
  headers?: Record<string, string>;
  status?: number;
  params?: Record<string, unknown>;
};
export type Case = {
  call: string;
  args: Record<string, unknown>;
  answer: unknown;
  responses?: Fixture[];
  me?: string;
};

const optional = new Set(
  "intro publisherPage imageUrl following wideUrl alias trans brief trackCount albumCount userId artists released saved releasedAt description explicit savedAt thread url tagArtist tracks source unavailable showId episodeId published publishedAt no disc aliases reason badges coverOf downloadable owner mine fixed ownerId private playCount savedCount commentCount shareCount updates trackIds preview second albums playlists shows users more total publisher episodeCount subscribed publisherId category subscribers note lastEpisode episodes avatarUrl time likes liked authorId location replied comments hot quality size peak gain lrc translation lines roman words level expires dates tags order shares sections genres moods languages bpm instrumental credits albumAwards versions facts awards sheets memory similar events last pictures video forwarded plays score device deviceId kind effective signature followers follows".split(
    " ",
  ),
);
function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
export function normalize(x: unknown, parent = ""): unknown {
  if (Array.isArray(x)) return x.map((v) => normalize(v));
  if (!object(x)) return x;
  const out: Record<string, unknown> = Object.create(null);
  for (const [k, v] of Object.entries(x)) {
    if (v === undefined) continue;
    if (
      optional.has(k) &&
      (v === false || v === 0 || v === "" || v === null || (Array.isArray(v) && !v.length))
    )
      continue;
    out[k] = parent === "privilege" && k === "id" ? String(v) : normalize(v, k);
  }
  return out;
}
export function diff(expected: unknown, actual: unknown, path = "$"): string[] {
  if (expected === actual) return [];
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const changes =
      expected.length === actual.length
        ? []
        : [path + ".length " + expected.length + " != " + actual.length];
    for (let i = 0; i < Math.max(expected.length, actual.length); i++)
      changes.push(...diff(expected[i], actual[i], path + "[" + i + "]"));
    return changes;
  }
  if (object(expected) && object(actual))
    return [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
      .sort()
      .flatMap((k) => diff(expected[k], actual[k], path + "." + k));
  return [path + " Go=" + JSON.stringify(expected) + " JS=" + JSON.stringify(actual)];
}
export async function replay(row: Case) {
  const pending = [...(row.responses || [])],
    errors: string[] = [];
  const h = await harness(
    ({ path, params, options }) => {
      const index = pending.findIndex((r) => r.path === path);
      if (index < 0) {
        errors.push("Unexpected request " + path);
        throw Error(errors.at(-1));
      }
      const [f] = pending.splice(index, 1);
      for (const [k, v] of Object.entries(f.params || {}))
        errors.push(...diff(v, params[k], path + "." + k));
      if (path === "/api/clientlog/encrypt/upload" && f.body === "$accepted") {
        const file = Buffer.from(options.body as ArrayBuffer);
        const name = /filename="([^"]+)"/.exec(file.toString("latin1"))?.[1];
        if (!name || !file.includes("NCBL")) throw Error("Malformed log upload");
        return { data: { successfiles: [name] } };
      }
      return new Response(
        typeof f.body === "string" ? f.body : JSON.stringify({ code: 200, ...(f.body as object) }),
        { headers: f.headers, status: f.status },
      );
    },
    {
      fastLogin: true,
      storage: row.me
        ? { account: { id: row.me, name: "Fixture" }, cookies: { MUSIC_U: "fixture" } }
        : {},
    },
  );
  let fn: unknown = h.plugin;
  for (const key of row.call.split(".")) {
    if (!object(fn) || !Object.hasOwn(fn, key)) throw Error("Unknown call " + row.call);
    fn = fn[key];
  }
  if (typeof fn !== "function") throw Error("Not callable");
  const result = await fn(row.args);
  errors.push(...pending.map((r) => "Unused response " + r.path));
  return [
    ...errors,
    ...diff(normalize(row.answer), normalize(result === undefined ? null : result)),
  ];
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const file = process.argv[2];
  if (!file) throw Error("Usage: tsx scripts/parity.ts cases.json");
  const load = async (file: string | URL) =>
    JSON.parse(
      await readFile(file, "utf8"),
      (_key: string, v: unknown, ctx?: { source?: string }) =>
        typeof v === "number" && Number.isInteger(v) && !Number.isSafeInteger(v) ? ctx?.source : v,
    ) as Case[];
  const rows = await load(file);
  const fixtures = await load(
    process.argv[3] || new URL("../tests/fixtures/parity.json", import.meta.url),
  );
  if (!Array.isArray(rows) || !rows.length) throw Error("Expected a nonempty array");
  let failures = 0;
  for (const [i, row] of rows.entries()) {
    try {
      if (!Object.hasOwn(row, "answer") || !object(row.args))
        throw Error("Expected args and answer");
      const match = row.responses
        ? undefined
        : fixtures.find((f) => f.call === row.call && isDeepStrictEqual(f.args, row.args));
      const changes = await replay({ ...match, ...row });
      if (!changes.length) continue;
      console.error(i, row.call, changes.join("\n"));
    } catch (e) {
      console.error(i, row.call, e instanceof Error ? e.message : String(e));
    }
    failures++;
  }
  console.log(rows.length + " cases, " + failures + " failed");
  if (failures) process.exitCode = 1;
}
