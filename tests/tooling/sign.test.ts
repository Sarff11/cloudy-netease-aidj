// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { signArchive } from "../../scripts/sign.ts";

// Cloudy checks cloudy.sig with Go's ed25519.Verify over the zip's bytes.
test("a release is signed with a Go-format Ed25519 key", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const goKey = Buffer.concat([seed, pub]).toString("base64");
  const zip = Buffer.from("PK\u0003\u0004 a plugin");
  const sig = Buffer.from(signArchive(zip, goKey), "base64");
  assert.equal(sig.length, 64);
  assert.ok(verify(null, zip, publicKey, sig));
  assert.throws(() => signArchive(zip, "c2hvcnQ="), /64 bytes/);
});
