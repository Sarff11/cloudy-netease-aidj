// SPDX-FileCopyrightText: 2026 Cloudy contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { accountNow, load, requireAccount, session, watchSession } from "./session.js";
import { fail, id, signalOf } from "./utils.js";

export interface CallContext {
  signal: AbortSignal;
  cookies: ReturnType<typeof snapshot>;
  assertCurrent(): void;
}

const snapshot = () => load("cookies", {});

export async function withCall<T>(
  args: unknown,
  run: (call: CallContext, self: string) => Promise<T> | T,
  signedIn = true,
): Promise<T> {
  const signal = signalOf(args);
  const controller = new AbortController();
  const abort = () => controller.abort();
  const epoch = session.epoch;
  const self = (signedIn ? requireAccount() : accountNow())?.id ?? "";
  const cookies = snapshot();
  const assertCurrent = () => {
    if (
      epoch !== session.epoch ||
      self !== (accountNow()?.id ?? "") ||
      cookies.MUSIC_U !== snapshot().MUSIC_U
    )
      throw fail("signIn", "NetEase account changed");
    if (signal?.aborted || controller.signal.aborted)
      throw fail("cancelled", "NetEase request cancelled");
  };
  const detach = watchSession(abort);
  signal?.addEventListener("abort", abort);
  try {
    assertCurrent();
    const result = await run({ signal: controller.signal, cookies, assertCurrent }, self);
    assertCurrent();
    return result;
  } catch (error) {
    assertCurrent();
    throw error;
  } finally {
    detach();
    signal?.removeEventListener("abort", abort);
  }
}

export function serviceStatus(code: unknown, allowed: number[] = [200]) {
  const n = Number(code);
  if (allowed.includes(n)) return;
  const names: Record<number, string> = {
    250: "sendRejected",
    301: "signIn",
    302: "signIn",
    401: "signIn",
    429: "rateLimited",
    507: "cloudFull",
  };
  throw Object.assign(
    fail(
      names[n] ?? "",
      "NetEase request failed" + (Number.isSafeInteger(n) ? ` (${n})` : ""),
      n === 429 || n >= 500,
    ),
    { serviceCode: n },
  );
}

export function optionalID(value: unknown) {
  try {
    return id(value);
  } catch {
    return "";
  }
}

export function milliseconds(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : 0;
}

export function uuid() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export function wait(ms: number, call: CallContext) {
  call.assertCurrent();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(fail("cancelled", "NetEase request cancelled"));
    };
    const timer = setTimeout(() => {
      call.signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    call.signal.addEventListener("abort", abort, { once: true });
  });
}
