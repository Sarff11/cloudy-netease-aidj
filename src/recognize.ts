// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { request } from "./api.js";
import { optionalID, serviceStatus, uuid, withCall } from "./call.js";
import { toTrack } from "./models.js";
import type { ServiceSong } from "./service-types.js";
import { fail } from "./utils.js";

interface MatchReply {
  code: number;
  data?: { result?: { song?: ServiceSong; startTime?: number }[] };
}

export const recognize = {
  match(args: { fingerprint: string; duration: number }) {
    return withCall(
      args,
      async (call) => {
        const { fingerprint, duration } = args;
        if (
          typeof fingerprint !== "string" ||
          !fingerprint.trim() ||
          !Number.isSafeInteger(duration) ||
          duration <= 0
        )
          throw fail("unavailable", "NetEase recognition requires a host fingerprint");
        const result = await request<MatchReply>(
          "https://interface.music.163.com/api/music/audio/match",
          {
            method: "POST",
            credentials: "omit",
            headers: {
              Accept: "*/*",
              "Accept-Language": "zh-CN,zh-TW;q=0.9,zh;q=0.8",
              "Cache-Control": "no-cache",
              "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
              Pragma: "no-cache",
              "Sec-CH-UA-Platform": '"Windows"',
              "Sec-Fetch-Dest": "empty",
              "Sec-Fetch-Mode": "cors",
              "Sec-Fetch-Site": "none",
            },
            body: new URLSearchParams({
              sessionId: uuid(),
              algorithmCode: "shazam_v2",
              duration: String(duration),
              rawdata: fingerprint,
              times: "2",
              decrypt: "1",
            }).toString(),
          },
          undefined,
          undefined,
          call,
        );
        serviceStatus(result?.code);
        return (result.data?.result ?? []).flatMap((row) =>
          row.song && optionalID(row.song.id)
            ? [
                {
                  track: toTrack(row.song),
                  ...(Number.isSafeInteger(row.startTime) ? { start: row.startTime } : {}),
                },
              ]
            : [],
        );
      },
      false,
    );
  },
};
