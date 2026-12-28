// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { harness, songDetails } from "./harness.ts";
import { AIDJ_CONFIG } from "../src/constants.ts";

const DOUHUA_TIMBRE = {
  data: {
    timbreOptionsInfos: [
      { name: "豆花", timbreKey: "F793-C2", defaultAudio: true },
      { name: "星尘", timbreKey: "M791-C2", defaultAudio: false },
    ],
  },
};

test("companion.verify validates authentic Douhua timbre and rejects substitutes", async () => {
  const ok = await harness(
    ({ path, url, params, options }) => {
      if (path === "/api/aidj/audio/timbre/get") {
        assert.equal(url.host, "interface3.music.163.com");
        assert.equal((params.header as Record<string, string>).os, "android");
        assert.equal((params.header as Record<string, string>).appver, "9.3.50");
        assert.match(options.headers["User-Agent"], /9\.3\.50/);
        return DOUHUA_TIMBRE;
      }
    },
    { signedIn: true },
  );
  assert.deepEqual(await ok.plugin.cloudy.companion.verify(), { voice: "F793-C2", name: "豆花" });

  // Missing Douhua voice must refuse rather than substitute.
  const missing = await harness(
    ({ path }) => {
      if (path === "/api/aidj/audio/timbre/get") {
        return { data: { timbreOptionsInfos: [{ name: "星尘", timbreKey: "M791-C2" }] } };
      }
    },
    { signedIn: true },
  );
  await assert.rejects(missing.plugin.cloudy.companion.verify(), /不会用其他音色替代/);

  // Changed Douhua timbreKey must refuse.
  const changed = await harness(
    ({ path }) => {
      if (path === "/api/aidj/audio/timbre/get") {
        return { data: { timbreOptionsInfos: [{ name: "豆花", timbreKey: "F999-X9" }] } };
      }
    },
    { signedIn: true },
  );
  await assert.rejects(changed.plugin.cloudy.companion.verify(), /音色标识已变化/);
});

test("companion.intros parses multi-clip audioMapping, filters untrusted voices/URLs, and clears cache on signOut", async () => {
  let timbreCalls = 0;
  const h = await harness(
    ({ path, params }) => {
      if (path === "/api/logout") return {};
      if (path === "/api/aidj/audio/timbre/get") {
        timbreCalls++;
        return DOUHUA_TIMBRE;
      }
      if (path === "/api/aidj/audio/rcmd/info") {
        assert.equal(params.timbreKey, "F793-C2");
        assert.equal(params.songIds, "101,102,103");
        return {
          data: {
            audioMapping: {
              "101": {
                type: "audio",
                value: {
                  audioList: [
                    {
                      audioUrl: "http://aidj.music.126.net/a1.mp3",
                      timbreKey: "F793-C2",
                      duration: 3.5,
                      gain: -4.2,
                    },
                    {
                      audioUrl: "https://aidj.music.163.com/a2.mp3",
                      timbreKey: "F793-C2",
                      duration: 2.0,
                      gain: -3.5,
                    },
                  ],
                },
              },
              // Wrong timbre must be dropped completely.
              "102": {
                type: "audio",
                value: {
                  audioList: [
                    {
                      audioUrl: "https://aidj.music.126.net/wrong.mp3",
                      timbreKey: "M791-C2",
                      duration: 4.0,
                    },
                  ],
                },
              },
              // Untrusted host must be dropped completely.
              "103": {
                type: "audio",
                value: {
                  audioList: [
                    {
                      audioUrl: "https://evil.example.com/spoof.mp3",
                      timbreKey: "F793-C2",
                      duration: 4.0,
                    },
                  ],
                },
              },
            },
          },
        };
      }
    },
    { signedIn: true },
  );

  const got = await h.plugin.cloudy.companion.intros({ ids: ["101", "102", "103", "101", "bad"] });
  assert.deepEqual(Object.keys(got), ["101"]);
  assert.deepEqual(got["101"], {
    audioUrl: "https://aidj.music.126.net/a1.mp3",
    voice: "F793-C2",
    durationMs: 5500,
    gainDb: -4.2,
    clips: [
      { audioUrl: "https://aidj.music.126.net/a1.mp3", durationMs: 3500, gainDb: -4.2 },
      { audioUrl: "https://aidj.music.163.com/a2.mp3", durationMs: 2000, gainDb: -3.5 },
    ],
  });
  assert.equal(timbreCalls, 1);

  // Second call reuses the 15-minute timbre cache.
  await h.plugin.cloudy.companion.intros({ ids: ["101", "102", "103"] });
  assert.equal(timbreCalls, 1);

  // Signing out invalidates the cached timbre and requires sign-in again.
  await h.plugin.signOut();
  await assert.rejects(h.plugin.cloudy.companion.intros({ ids: ["101"] }), { code: "signIn" });
});

test("companion requests follow AIDJ_CONFIG and non-200 answers surface their status code", async () => {
  const h = await harness(
    ({ path, params, options }) => {
      if (path === "/api/aidj/audio/timbre/get") {
        const header = params.header as Record<string, string>;
        assert.equal(header.os, AIDJ_CONFIG.os);
        assert.equal(header.osver, AIDJ_CONFIG.osVer);
        assert.equal(header.appver, AIDJ_CONFIG.appVer);
        assert.equal(header.versioncode, AIDJ_CONFIG.versionCode);
        assert.equal(header.channel, AIDJ_CONFIG.channel);
        assert.equal(header.resolution, AIDJ_CONFIG.resolution);
        assert.equal(options.headers["User-Agent"], AIDJ_CONFIG.userAgent);
        return DOUHUA_TIMBRE;
      }
      if (path === "/api/aidj/audio/rcmd/info") return { code: 503 };
    },
    { signedIn: true },
  );
  assert.deepEqual(await h.plugin.cloudy.companion.verify(), { voice: "F793-C2", name: "豆花" });
  await assert.rejects(h.plugin.cloudy.companion.intros({ ids: ["101"] }), (error: unknown) => {
    const e = error as { code?: string; message?: string };
    return e.code === "unavailable" && /code=503/.test(e.message || "");
  });

  const down = await harness(
    ({ path }) => {
      if (path === "/api/aidj/audio/timbre/get") return { code: 502 };
    },
    { signedIn: true },
  );
  await assert.rejects(down.plugin.cloudy.companion.verify(), /code=502/);
});

test("cloudy.radio.fm forwards SCENE_RCMD subMode to NetEase", async () => {
  const h = await harness(
    ({ path, params }) => {
      if (path === "/api/v1/radio/get") {
        assert.equal(params.mode, "SCENE_RCMD");
        assert.equal(params.subMode, "NIGHT_EMO");
        assert.equal(params.limit, 3);
        return { data: [{ id: 501 }, { id: 502 }] };
      }
      if (path === "/api/v3/song/detail") return songDetails(params);
    },
    { signedIn: true },
  );
  const tracks = await h.plugin.cloudy.radio.fm({ mode: "SCENE_RCMD:NIGHT_EMO" });
  assert.deepEqual(
    tracks.map((t) => t.id),
    ["501", "502"],
  );
});

test("companion.verify clears timbre cache on refused/signIn but keeps it on transient unavailable", async () => {
  // 1. refused (timbreKey changed) clears cache so subsequent intros cannot reuse it.
  {
    let checks = 0;
    let rcmdCalls = 0;
    const h = await harness(
      ({ path }) => {
        if (path === "/api/aidj/audio/timbre/get") {
          checks++;
          const timbreKey = checks === 1 ? "F793-C2" : "CHANGED";
          return { data: { timbreOptionsInfos: [{ name: "豆花", timbreKey }] } };
        }
        if (path === "/api/aidj/audio/rcmd/info") {
          rcmdCalls++;
          return {
            data: {
              audioMapping: {
                "101": {
                  type: "audio",
                  value: {
                    audioList: [
                      {
                        audioUrl: "https://aidj.music.126.net/demo.mp3",
                        timbreKey: "F793-C2",
                        duration: 1,
                      },
                    ],
                  },
                },
              },
            },
          };
        }
      },
      { signedIn: true },
    );
    await h.plugin.cloudy.companion.verify();
    await assert.rejects(h.plugin.cloudy.companion.verify(), /音色标识已变化/);
    await assert.rejects(h.plugin.cloudy.companion.intros({ ids: ["101"] }), /音色标识已变化/);
    assert.equal(checks, 3);
    assert.equal(rcmdCalls, 0);
  }

  // 2. signIn (401) clears cache so subsequent intros re-verify timbre.
  {
    let checks = 0;
    const h = await harness(
      ({ path }) => {
        if (path === "/api/aidj/audio/timbre/get") {
          checks++;
          if (checks === 2) return { code: 401 };
          return DOUHUA_TIMBRE;
        }
        if (path === "/api/aidj/audio/rcmd/info") {
          return { data: { audioMapping: {} } };
        }
      },
      { signedIn: true },
    );
    await h.plugin.cloudy.companion.verify();
    await assert.rejects(h.plugin.cloudy.companion.verify(), { code: "signIn" });
    await h.plugin.cloudy.companion.intros({ ids: ["101"] });
    assert.equal(checks, 3);
  }

  // 3. unavailable (503) keeps valid cache within TTL so transient glitches do not break intros.
  {
    let checks = 0;
    let rcmdCalls = 0;
    const h = await harness(
      ({ path }) => {
        if (path === "/api/aidj/audio/timbre/get") {
          checks++;
          if (checks === 2) return { code: 503 };
          return DOUHUA_TIMBRE;
        }
        if (path === "/api/aidj/audio/rcmd/info") {
          rcmdCalls++;
          return { data: { audioMapping: {} } };
        }
      },
      { signedIn: true },
    );
    await h.plugin.cloudy.companion.verify();
    await assert.rejects(h.plugin.cloudy.companion.verify(), { code: "unavailable" });
    await h.plugin.cloudy.companion.intros({ ids: ["101"] });
    assert.equal(checks, 2);
    assert.equal(rcmdCalls, 1);
  }
});
