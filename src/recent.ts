// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ByID } from "./types.js";
import { social } from "./activity.js";
export async function recent() {
  return (await social.plays({ limit: 100 })).map((p) => p.track);
}
export async function played(_args: ByID) {}
