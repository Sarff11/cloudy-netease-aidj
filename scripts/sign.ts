// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createPrivateKey, sign } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./metadata.ts";

// The PKCS #8 header Node wants in front of a raw Ed25519 seed.
const seedHeader = Buffer.from("302e020100300506032b657004220420", "hex");

// signArchive signs a release zip with Cloudy's release key: the key as Go
// keeps it, base64 of 64 bytes, seed first. Cloudy installs a plugin whose
// release carries this signature as official.
export function signArchive(bytes: Uint8Array, privateKey: string) {
  const raw = Buffer.from(privateKey.trim(), "base64");
  if (raw.length !== 64) throw new Error("The release key is not 64 bytes of base64");
  const key = createPrivateKey({
    key: Buffer.concat([seedHeader, raw.subarray(0, 32)]),
    format: "der",
    type: "pkcs8",
  });
  return sign(null, bytes, key).toString("base64");
}

// Writes cloudy.sig next to the one zip of dist/release.
export async function signRelease(privateKey: string, output = resolve(root, "dist/release")) {
  const zips = (await readdir(output)).filter((name) => name.endsWith(".zip"));
  if (zips.length !== 1) throw new Error(`Expected one zip in ${output}, found ${zips.length}`);
  const bytes = await readFile(resolve(output, zips[0]));
  await writeFile(resolve(output, "cloudy.sig"), signArchive(bytes, privateKey) + "\n");
  console.log(`Signed ${zips[0]}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const key = process.env.MYGO_UPDATER_PRIVATE_KEY;
  if (!key) throw new Error("MYGO_UPDATER_PRIVATE_KEY is not set");
  await signRelease(key);
}
