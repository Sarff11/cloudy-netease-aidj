// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { harness, song, songDetails } from "./harness.ts";

test("jyeffect and sky SVIP qualities are accepted and request flac", async () => {
  for (const level of ["jyeffect", "sky"]) {
    const h = await harness(({ path, params }) => {
      assert.equal(path, "/api/song/enhance/player/url/v1");
      assert.equal(params.level, level);
      assert.equal(params.encodeType, "flac");
      return { data: [{ id: 1, url: "http://m1.music.126.net/a.flac", type: "flac", level }] };
    });
    assert.equal(h.plugin.setSetting({ key: "quality", value: level }), undefined);
    const out = await h.plugin.stream({ id: "1", quality: level });
    assert.equal(out.quality, level);
    assert.equal(out.type, "flac");
    assert.equal(out.url, "https://m1.music.126.net/a.flac");
  }
});

test("similarSongs fetches and hydrates tracks with clamped limit", async () => {
  const h = await harness(({ path, params }) => {
    if (path === "/api/v1/discovery/simiSong") {
      assert.equal(params.songid, "42");
      assert.equal(params.limit, 100);
      return { songs: [song(100), song(101)] };
    }
    if (path === "/api/v3/song/detail") return songDetails(params);
    return undefined;
  });
  const tracks = await h.plugin.cloudy.extras.similarSongs({ id: "42", limit: 999 });
  assert.deepEqual(
    tracks.map((t) => [t.id, t.unavailable]),
    [
      ["100", false],
      ["101", false],
    ],
  );
  await assert.rejects(h.plugin.cloudy.extras.similarSongs({ id: "abc" }), /Invalid NetEase ID/);
});

test("cloudMatch requires login, supports unmatching with 0, and fails on write refusal", async () => {
  const guest = await harness(() => ({}));
  await assert.rejects(
    guest.plugin.cloudy.extras.cloudMatch({ fileId: "11", targetId: "22" }),
    (e: { code?: string }) => e.code === "signIn",
  );

  const ok = await harness(
    ({ path, params }) => {
      assert.equal(path, "/api/cloud/user/song/match");
      assert.equal(params.uid, "7");
      assert.equal(params.songId, "11");
      assert.equal(params.adjustSongId, "0");
      return { matchSuccess: true };
    },
    { signedIn: true },
  );
  assert.deepEqual(await ok.plugin.cloudy.extras.cloudMatch({ fileId: "11", targetId: "0" }), {
    ok: true,
  });

  const denied = await harness(() => ({ matchSuccess: false, message: "not matched" }), {
    signedIn: true,
  });
  await assert.rejects(
    denied.plugin.cloudy.extras.cloudMatch({ fileId: "11", targetId: "22" }),
    (e: { code?: string; message?: string }) => e.code === "refused" && e.message === "not matched",
  );

  const badStatus = await harness(() => ({ status: 500, msg: "write failed" }), {
    signedIn: true,
  });
  await assert.rejects(
    badStatus.plugin.cloudy.extras.cloudMatch({ fileId: "11", targetId: "22" }),
    (e: { code?: string }) => e.code === "refused",
  );

  const apiErr = await harness(() => ({ code: 400, message: "song missing" }), {
    signedIn: true,
  });
  await assert.rejects(
    apiErr.plugin.cloudy.extras.cloudMatch({ fileId: "11", targetId: "22" }),
    (e: { code?: string; message?: string }) =>
      e.code === "refused" && e.message === "song missing",
  );
});

test("resolveLink parses local NetEase URLs without fetching", async () => {
  const h = await harness(() => {
    throw new Error("should not hit network");
  });
  const cases = [
    [
      "分享单曲 https://music.163.com/#/song?id=12345&userid=9（来自@网易云音乐）",
      "track",
      "12345",
    ],
    ["https://y.music.163.com/m/playlist?id=67890", "playlist", "67890"],
    ["https://music.163.com/album/222", "album", "222"],
    ["https://music.163.com/#/artist?id=333", "artist", "333"],
    ["https://y.music.163.com/m/djradio?id=444", "show", "444"],
    ["https://music.163.com/#/program?id=555", "episode", "555"],
    ["https://music.163.com/#/user/home?id=666", "user", "666"],
    ["https://music.163.com/m/#/user?id=777", "user", "777"],
  ] as const;
  for (const [text, kind, id] of cases) {
    const out = await h.plugin.cloudy.extras.resolveLink({ text });
    assert.equal(out?.kind, kind, text);
    assert.equal(out?.id, id, text);
    assert.ok(out?.url.startsWith("https://music.163.com/"), text);
  }
  assert.equal(await h.plugin.cloudy.extras.resolveLink({ text: "周杰伦 晴天" }), null);
  assert.equal(
    await h.plugin.cloudy.extras.resolveLink({ text: "https://music.163.com/song?id=0" }),
    null,
  );
  assert.equal(
    await h.plugin.cloudy.extras.resolveLink({
      text: "https://evil-music.163.com.example/song?id=1",
    }),
    null,
  );
  assert.equal(h.calls.length, 0);
});

test("resolveLink follows up to 4 anonymous HTTPS 163cn.tv redirects safely", async () => {
  const hops = [
    ["https://163cn.tv/hop1", "https://163cn.tv/hop2"],
    ["https://163cn.tv/hop2", "https://163cn.tv/hop3"],
    ["https://163cn.tv/hop3", "https://163cn.tv/hop4"],
    ["https://163cn.tv/hop4", "https://y.music.163.com/m/song?id=999"],
  ];
  const h = await harness(
    ({ url, options }) => {
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "manual");
      const cookie = Object.keys(options.headers || {}).find((k) => k.toLowerCase() === "cookie");
      assert.equal(cookie, undefined);
      const hit = hops.find(([from]) => from === url.href);
      assert.ok(hit, url.href);
      return new Response(null, { status: 302, headers: { location: hit[1] } });
    },
    { signedIn: true },
  );
  assert.deepEqual(
    await h.plugin.cloudy.extras.resolveLink({ text: "听歌 https://163cn.tv/hop1。" }),
    { kind: "track", id: "999", url: "https://music.163.com/song?id=999" },
  );
  assert.equal(h.calls.length, 4);

  const tooMany = await harness(
    ({ url }) =>
      new Response(null, {
        status: 302,
        headers: {
          location: url.pathname === "/h4" ? "https://163cn.tv/h5" : "https://163cn.tv/h4",
        },
      }),
    { signedIn: true },
  );
  assert.equal(
    await tooMany.plugin.cloudy.extras.resolveLink({ text: "https://163cn.tv/h1" }),
    null,
  );
  assert.equal(tooMany.calls.length, 4);

  const unsafeTargets = [
    "http://music.163.com/song?id=1",
    "https://evil.example/song?id=1",
    "https://user:pass@music.163.com/song?id=1",
    "https://music.163.com:8443/song?id=1",
  ];
  for (const location of unsafeTargets) {
    const bad = await harness(() => new Response(null, { status: 302, headers: { location } }), {
      signedIn: true,
    });
    assert.equal(
      await bad.plugin.cloudy.extras.resolveLink({ text: "https://163cn.tv/bad" }),
      null,
    );
  }

  const httpShort = await harness(() => {
    throw new Error("must not fetch http short link");
  });
  assert.equal(
    await httpShort.plugin.cloudy.extras.resolveLink({ text: "http://163cn.tv/x" }),
    null,
  );
  assert.equal(httpShort.calls.length, 0);
});

test("sortedComments maps sort modes and preserves cursor pagination", async () => {
  const seen: Record<string, unknown>[] = [];
  const h = await harness(({ path, params }) => {
    assert.equal(path, "/api/v2/resource/comments");
    seen.push(params);
    return {
      data: {
        totalCount: 120,
        hasMore: true,
        cursor: params.sortType === 2 ? "normalHot#15" : "1700000000000",
        comments: [
          { commentId: 1, content: "hi", time: 1700000000000, user: { userId: 2, nickname: "A" } },
        ],
      },
    };
  });
  const r1 = await h.plugin.cloudy.extras.sortedComments({
    thread: "R_SO_4_10",
    sort: "recommend",
    pageNo: 1,
    pageSize: 20,
  });
  const r2 = await h.plugin.cloudy.extras.sortedComments({
    thread: "R_SO_4_10",
    sort: "hot",
    pageNo: 2,
    pageSize: 15,
    cursor: "normalHot#15",
  });
  const r3 = await h.plugin.cloudy.extras.sortedComments({
    thread: "R_SO_4_10",
    sort: "latest",
    pageNo: 2,
    pageSize: 20,
    cursor: "1699999999999",
  });
  assert.equal(seen[0].sortType, 99);
  assert.equal(seen[0].showInner, true);
  assert.equal(seen[0].cursor, "0");
  assert.equal(seen[1].sortType, 2);
  assert.equal(seen[1].showInner, true);
  assert.equal(seen[1].cursor, "normalHot#15");
  assert.equal(seen[2].sortType, 3);
  assert.equal(seen[2].showInner, true);
  assert.equal(seen[2].cursor, "1699999999999");
  assert.equal(r1.total, 120);
  assert.equal(r2.more, true);
  assert.equal(r2.cursor, "normalHot#15");
  assert.equal(r3.cursor, "1700000000000");
  assert.equal(r3.comments[0].text, "hi");
  await assert.rejects(
    h.plugin.cloudy.extras.sortedComments({
      thread: "../bad",
      sort: "hot",
      pageNo: 1,
      pageSize: 10,
    }),
    /Invalid thread ID/,
  );
});

test("listeningCount returns empty without calling dead endpoints and validates IDs", async () => {
  const h = await harness(() => {
    throw new Error("must not make network request");
  });
  assert.deepEqual(await h.plugin.cloudy.extras.listeningCount({ id: "5" }), {
    count: 0,
    text: "",
  });
  assert.equal(h.calls.length, 0);
  await assert.rejects(h.plugin.cloudy.extras.listeningCount({ id: "bad" }));
});

test("newSongs and newAlbums validate area and map results", async () => {
  const h = await harness(({ path, params }) => {
    if (path === "/api/v1/discovery/new/songs") {
      assert.equal(params.areaId, 7);
      return { data: [song(1), song(2), song(3)] };
    }
    if (path === "/api/v3/song/detail") return songDetails(params);
    if (path === "/api/album/new") {
      assert.equal(params.area, "JP");
      assert.equal(params.limit, 2);
      assert.equal(params.offset, 4);
      return {
        albums: [{ id: 88, name: "New JP", picUrl: "http://p1.music.126.net/c.jpg" }],
        total: 10,
      };
    }
    return undefined;
  });
  const songs = await h.plugin.cloudy.extras.newSongs({ area: 7, limit: 2 });
  assert.deepEqual(
    songs.map((t) => t.id),
    ["1", "2"],
  );
  await assert.rejects(h.plugin.cloudy.extras.newSongs({ area: 123 }), /Invalid new songs area/);

  const albums = await h.plugin.cloudy.extras.newAlbums({ area: "jp", limit: 2, offset: 4 });
  assert.equal(albums.albums.length, 1);
  assert.equal(albums.albums[0].id, "88");
  assert.equal(albums.total, 10);
  assert.equal(albums.more, true);
  await assert.rejects(h.plugin.cloudy.extras.newAlbums({ area: "XX" }), /Invalid new albums area/);
});

test("playlistTags and highQualityByTag group tags and expose lastTime", async () => {
  const h = await harness(({ path, params }) => {
    if (path === "/api/playlist/catalogue") {
      return {
        categories: { "1": "风格", "0": "语种" },
        sub: [
          { name: "华语", category: 0 },
          { name: "华语", category: 0 },
          { name: "流行", category: 1 },
        ],
      };
    }
    if (path === "/api/playlist/highquality/tags") {
      return { tags: [{ name: "华语" }, { name: "摇滚" }, { name: "摇滚" }] };
    }
    if (path === "/api/playlist/highquality/list") {
      assert.equal(params.cat, "摇滚");
      assert.equal(params.limit, "10");
      assert.equal(params.lasttime, "12345");
      return {
        playlists: [{ id: 9, name: "HQ Rock", coverImgUrl: "http://p1.music.126.net/p.jpg" }],
        more: true,
        lasttime: 67890,
      };
    }
    return undefined;
  });
  assert.deepEqual(await h.plugin.cloudy.extras.playlistTags(), {
    categories: [
      { name: "语种", tags: ["华语"] },
      { name: "风格", tags: ["流行"] },
    ],
    highQualityTags: ["华语", "摇滚"],
  });
  const hq = await h.plugin.cloudy.extras.highQualityByTag({
    tag: "摇滚",
    limit: 10,
    before: 12345,
  });
  assert.equal(hq.playlists[0].id, "9");
  assert.equal(hq.more, true);
  assert.equal(hq.lastTime, 67890);
});

test("mvUrl picks highest safe playable quality and rejects unsafe URLs", async () => {
  const tried: unknown[] = [];
  const h = await harness(({ path, params }) => {
    if (path === "/api/v3/song/detail") return { songs: [{ id: 1, mv: 55 }] };
    if (path === "/api/v1/mv/detail") {
      return {
        data: {
          id: 55,
          name: "Test MV",
          artists: [{ name: "A" }, { name: "B" }],
          cover: "http://p1.music.126.net/mv.jpg",
          duration: 210000,
          brs: [{ br: 1080 }, { br: 720 }, { br: 480 }],
        },
      };
    }
    if (path === "/api/song/enhance/play/mv/url") {
      tried.push(params.r);
      if (params.r === 1080) return { data: { url: "javascript:alert(1)", r: 1080 } };
      return { data: { url: "http://vod.music.126.net/test.mp4", r: 720 } };
    }
    return undefined;
  });
  assert.deepEqual(await h.plugin.cloudy.extras.mvUrl({ id: "1" }), {
    mvId: "55",
    title: "Test MV",
    artist: "A / B",
    coverUrl: "https://p1.music.126.net/mv.jpg",
    url: "https://vod.music.126.net/test.mp4",
    quality: 720,
    duration: 210000,
  });
  assert.deepEqual(tried, [1080, 720]);

  const noMv = await harness(() => ({ songs: [{ id: 1, mv: 0 }] }));
  assert.equal(await noMv.plugin.cloudy.extras.mvUrl({ id: "1" }), null);

  const unsafeOnly = await harness(({ path }) => {
    if (path === "/api/v3/song/detail") return { songs: [{ id: 1, mv: 55 }] };
    if (path === "/api/v1/mv/detail") {
      return { data: { id: 55, name: "Bad", cover: "data:text/html,x", brs: { "480": "1" } } };
    }
    return { data: { url: "file:///etc/passwd", r: 480 } };
  });
  assert.equal(await unsafeOnly.plugin.cloudy.extras.mvUrl({ id: "1" }), null);
});
