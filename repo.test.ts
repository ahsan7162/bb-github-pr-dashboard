// Release guard: bb installs this plugin with a full `git clone`, so every branch and tag ships with
// every release. The bb store reads its pictures from the repository, so those few are allowed; other
// media is a GitHub attachment or a release file, never git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const MEDIA = /\.(mp4|mov|webm|mkv|avi|gif|png|jpe?g|webp)$/i;
const STORE_PICTURE = /^screenshots\/[^/]+\.webp$/;
const MAX_BYTES = 1_000_000;

test("no media but the store pictures, and no large file, in any branch or tag", (t) => {
  let objects: string;
  try {
    // Every blob reachable from any branch or tag, history included: that is what a clone downloads.
    const list = execFileSync("git", ["rev-list", "--objects", "--branches", "--tags"], { encoding: "utf8", maxBuffer: 64 << 20 });
    objects = execFileSync("git", ["cat-file", "--batch-check=%(objecttype) %(objectsize) %(rest)"], {
      input: list,
      encoding: "utf8",
      maxBuffer: 64 << 20,
    });
  } catch {
    return t.skip("not a git checkout");
  }
  const blobs = objects
    .split("\n")
    .map((line) => line.match(/^blob (\d+) (.+)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({ size: Number(m[1]), path: m[2]! }));
  assert.deepEqual(blobs.filter((b) => MEDIA.test(b.path) && !STORE_PICTURE.test(b.path)).map((b) => b.path), [], "only the store pictures (screenshots/*.webp) go in git");
  assert.deepEqual(blobs.filter((b) => b.size > MAX_BYTES).map((b) => `${b.path} (${b.size} B)`), [], "files over 1 MB ship with every install");
});
