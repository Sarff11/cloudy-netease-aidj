// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { chacha20 } from "@noble/ciphers/chacha.js";
import { bytesToHex, hexToBytes, concatBytes } from "@noble/ciphers/utils.js";
import { deviceID } from "./api.js";
import { EAPI_UA, SITE } from "./constants.js";
import { load } from "./session.js";
import { id } from "./utils.js";

const le = (n: number, size = 4) => Uint8Array.from({ length: size }, (_, i) => n >>> (8 * i));
const bytes = (s: string) =>
  Uint8Array.from(
    encodeURIComponent(s).replace(/%([A-F0-9]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    ),
    (c) => c.charCodeAt(0),
  );
// A single play record fits one raw Zstandard block and one NCBL frame.
export function encode(
  meta: Uint8Array,
  body: Uint8Array,
  key: Uint8Array,
  uuid: Uint8Array,
  seq: number,
) {
  const n = body.length;
  if (n + 10 > 32768 || meta.length > 65461) throw Error("Record too large");
  const packed = concatBytes(
    hexToBytes("28b52ffd"),
    n < 256 ? le(32 + (n << 8), 2) : le(96 + ((n - 256) << 8), 3),
    le((n << 3) | 1, 3),
    body,
  );
  key = new Uint8Array(key);
  key[0] = Math.min(key[0], 162);
  const mod = 0xfd90bd466ff9bc8a3fec2fbcf263b90d5c564879fa5d7aab89b31c1d5cb4139dn;
  const k = BigInt("0x" + bytesToHex(key));
  let v = k;
  for (let i = 0; i < 16; i++) v = (v * v) % mod;
  const wrapped = hexToBytes(((v * k) % mod).toString(16).padStart(64, "0"));
  const nonce = uuid.slice(0, 12),
    counter = new DataView(uuid.buffer, uuid.byteOffset, 16).getUint32(12, true) >>> 2;
  return concatBytes(
    bytes("NCBL"),
    le(3),
    le(74 + meta.length, 2),
    uuid,
    wrapped,
    le(seq),
    le(seq),
    le(packed.length + 6),
    le(0x4343, 2),
    le(meta.length, 2),
    chacha20(wrapped, nonce, meta, undefined, counter),
    le(packed.length, 2),
    le(seq),
    chacha20(key, nonce, packed, undefined, counter),
  );
}
type Play = {
  track: { source?: string; id: string; extra?: { fee?: number } };
  quality?: string;
  duration: number;
  from?: string;
};
const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
function data(p: Play, ms: number, seconds?: number, ended = false) {
  const level = p.quality || "exhigh",
    song = id(p.track.id),
    list = p.from && /^[1-9]\d*$/.test(p.from),
    source = list ? p.from : song;
  const start = seconds === undefined;
  const ref = "[F:63][" + ms + "#" + (start ? 933 : 616) + "#3.1.17#204416#c9156c3][e][2]";
  const refs = (start ? [18, 12, 0, 5, 0] : [87, 81, 75, 69, 63]).map(
    (i) => "[F:26][s][" + i + "][_ai]",
  );
  if (start)
    refs[2] = ref + "[8][cell_pc_main_tab_entrance:6|page_pc_main_tab][我喜欢的音乐:spm::|:::]";
  return {
    mode: "circulation",
    download: 0,
    alg: "",
    status: "front",
    id: song,
    bitrate: level === "standard" ? 128 : level === "higher" ? 192 : level === "exhigh" ? 320 : 999,
    type: "song",
    is_listentogether: 0,
    source: "list",
    is_heart: 0,
    resource_ratio: "",
    resource_time: Math.trunc(p.duration / 1000),
    musiceffect_id: start ? "" : "1001",
    app_mode: start ? 2 : 1,
    bitrate_level: level,
    _addrefer:
      ref +
      (start
        ? "[23][cell_pc_songlist_song:2|page_pc_songlist_songflow|page_mine_like_music]["
        : "[92][btn_pc_cover_play|cell_pc_songlist_song:6|page_pc_songlist_songflow|page_mine_like_music][:::|") +
      song +
      ":song:x:x|:::|" +
      source +
      ":list::]",
    _multirefers: refs,
    vipType: "",
    fee: p.track.extra?.fee || 0,
    file: 4,
    rightSource: 0,
    sourceId: source,
    sourcetype: list ? "list" : "track",
    libra_abt: "",
    channel: "netease",
    curStartChannel: "",
    ...(start
      ? {}
      : {
          time: seconds,
          realtime: seconds,
          end: ended ? "playend" : "ui",
          lyriceffect: "default",
          displayMode: "classic",
        }),
  };
}
async function send(play: Play, seconds?: number, ended?: boolean) {
  if (play.track.source !== "netease" && play.track.source !== "netease-aidj")
    throw Error("Wrong source");
  const c = load("cookies", {}),
    ms = Date.now();
  if (!c.MUSIC_U) throw Error("sign in first");
  if (!globalThis.crypto?.getRandomValues) throw Error("Secure randomness required for NCBL");
  const meta = {
    "JSESSIONID-WYYY": c["JSESSIONID-WYYY"] || "",
    MUSIC_U: c.MUSIC_U,
    NMTID: c.NMTID || "",
    WEVNSM: "1.0.0",
    WNMCID: c.WNMCID || bytesToHex(random(3)) + "." + ms + ".01.0",
    __csrf: c.__csrf || "",
    _iuqxldmzr_: "33",
    _ntes_nnid: c._ntes_nnid || ",",
    _ntes_nuid: c._ntes_nuid || "",
    appver: "3.1.17.204416",
    channel: "netease",
    clientSign: "",
    deviceId: deviceID(),
    mode: "",
    ntes_kaola_ad: "1",
    os: "pc",
    osver: "Microsoft-Windows-10-Professional-build-19045-64bit",
  };
  const Cookie = Object.entries(meta)
    .map(([k, v]) => k + "=" + v + (k === "__csrf" ? "; __remember_me=true" : ""))
    .join("; ");
  const uuid = random(16);
  uuid[6] = (uuid[6] & 15) | 64;
  uuid[8] = (uuid[8] & 63) | 128;
  const record = data(play, ms, seconds, ended);
  const file = encode(
    bytes(JSON.stringify(meta)),
    bytes(
      Math.floor(ms / 1000) +
        "\x01" +
        (seconds === undefined ? "_plv" : "_pld") +
        "\x01" +
        JSON.stringify(record, Object.keys(record).sort()) +
        "\n",
    ),
    random(32),
    uuid,
    new DataView(random(2).buffer).getUint16(0, true),
  );
  const b = bytesToHex(random(16)),
    name =
      "op_" +
      (10000 + Math.floor(Math.random() * 90000)) +
      "_0_" +
      (1 + new DataView(random(4).buffer).getUint32(0, true));
  const body = concatBytes(
    bytes(
      "--" +
        b +
        '\r\nContent-Disposition: form-data; name="file"; filename="' +
        name +
        '"\r\nContent-Type: multipart/form-data\r\n\r\n',
    ),
    file,
    bytes("\r\n--" + b + "--\r\n"),
  );
  for (const origin of ["https://clientlog3.music.163.com", SITE]) {
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(origin + "/api/clientlog/encrypt/upload?multiupload=true", {
        method: "POST",
        signal: controller.signal,
        redirect: "error",
        headers: {
          Cookie,
          "Content-Type": "multipart/form-data; boundary=" + b,
          Referer: SITE + "/di",
          "User-Agent": EAPI_UA,
          "Accept-Language": "zh-CN,zh;q=0.8",
        },
        body: body.slice().buffer,
      }).catch((e) => {
        if (origin === SITE || controller.signal.aborted) throw e;
        return null;
      });
      if (!res) continue;
      const r = (await res.json()) as { code: number; data?: { successfiles?: string[] } };
      if (!res.ok || r.code !== 200 || !r.data?.successfiles?.includes(name))
        throw Error("Playback log refused");
      return;
    } finally {
      clearTimeout(timer);
    }
  }
}
export const scrobble = {
  start: ({ play }: { play: Play }) => send(play),
  end: ({ play, seconds, ended }: { play: Play; seconds: number; ended: boolean }) =>
    send(play, Math.max(0, seconds), ended),
};
