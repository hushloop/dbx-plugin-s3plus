import assert from "node:assert/strict";
import { test } from "node:test";

import { TREE_ROOT, baseNameOfUri, canonicalListUri, normalizePathInput, parentOfUri, sameEntryUri } from "./path-navigation.js";

test("normalizePathInput accepts scheme, slash, and whitespace variants", () => {
  assert.equal(normalizePathInput("s3://bucket/a/b"), "s3://bucket/a/b");
  assert.equal(normalizePathInput("s3:/bucket/a/b"), "s3://bucket/a/b");
  assert.equal(normalizePathInput("/bucket/a/b/"), "s3://bucket/a/b");
  assert.equal(normalizePathInput("  bucket/a/b  "), "s3://bucket/a/b");
  assert.equal(normalizePathInput("bucket//a///b"), "s3://bucket/a/b");
  assert.equal(normalizePathInput("bucket"), "s3://bucket");
});

test("normalizePathInput collapses empty input to the tree root", () => {
  assert.equal(normalizePathInput(""), TREE_ROOT);
  assert.equal(normalizePathInput("   "), TREE_ROOT);
  assert.equal(normalizePathInput("s3:/"), TREE_ROOT);
  assert.equal(normalizePathInput("///"), TREE_ROOT);
});

test("normalizePathInput treats pasted paths as key paths on bucket-scoped connections", () => {
  const scoped = { bucketScoped: true, scopedBucket: "pinned" };
  assert.equal(normalizePathInput("a/b/c", scoped), "s3:/a/b/c");
  // A full URI pasted into a pinned connection still resolves: the bucket
  // segment matches and is stripped instead of being read as a key.
  assert.equal(normalizePathInput("s3://pinned/a/b", scoped), "s3:/a/b");
  assert.equal(normalizePathInput("s3://other/a", scoped), "s3:/other/a");
  assert.equal(normalizePathInput("", scoped), TREE_ROOT);
});

test("parentOfUri returns the containing folder with a trailing slash", () => {
  assert.equal(parentOfUri("s3://bucket/a/b/file.txt"), "s3://bucket/a/b/");
  assert.equal(parentOfUri("s3://bucket/file.txt"), "s3://bucket/");
  assert.equal(parentOfUri("s3:/a/file.txt"), "s3:/a/");
  // Folder inputs keep parent semantics (matches the rename flow's needs).
  assert.equal(parentOfUri("s3://bucket/a/"), "s3://bucket/");
  assert.equal(parentOfUri("s3://bucket/"), "s3://bucket/");
});

test("sameEntryUri matches encoded backend URIs against raw pasted paths", () => {
  assert.equal(sameEntryUri("s3://bucket/%E5%AF%B9%E8%B4%A6%E5%8D%95/9%E6%9C%88.csv", "s3://bucket/对账单/9月.csv"), true);
  assert.equal(sameEntryUri("s3://bucket/report%202025.xlsx", "s3://bucket/report 2025.xlsx"), true);
  assert.equal(sameEntryUri("s3://bucket/a.txt", "s3://bucket/b.txt"), false);
  // Both sides decode exactly once, consistently: a pasted path containing a
  // literal "%2F" sequence reads as an encoded slash and will not match a key
  // that literally contains "%2F" — an unavoidable pasted-path ambiguity.
  assert.equal(sameEntryUri("s3://bucket/literal%252Fkey", "s3://bucket/literal%252Fkey"), true);
});

test("baseNameOfUri decodes the final segment for display", () => {
  assert.equal(baseNameOfUri("s3://bucket/%E5%AF%B9%E8%B4%A6%E5%8D%95/9%E6%9C%88.csv"), "9月.csv");
  assert.equal(baseNameOfUri("s3://bucket/plain.txt"), "plain.txt");
});

test("canonicalListUri rebuilds typed key paths into the listing's bucket form", () => {
  const scoped = { bucketScoped: true, scopedBucket: "bucket" };
  // Regression: typed navigation used to leave currentUri in key form, which
  // broke breadcrumbs, tree expansion, file location and the post-upload
  // folder refresh — everything that compares it with listing data.
  assert.equal(canonicalListUri("s3:/a/b/", scoped), "s3://bucket/a/b/");
  assert.equal(canonicalListUri("a/b", scoped), "s3://bucket/a/b/");
  // A pasted full URI strips the bucket once, then re-adds it canonically.
  assert.equal(canonicalListUri("s3://bucket/a/b", scoped), "s3://bucket/a/b/");
  // The typed bare bucket name IS the bucket root on a pinned connection —
  // the same shape the upload dialog's prefill round-trip produces.
  assert.equal(canonicalListUri("bucket", scoped), TREE_ROOT);
  // Unicode and spaces survive the round trip through the backend encoding.
  assert.equal(canonicalListUri("s3:/资料/2026/", scoped), "s3://bucket/%E8%B5%84%E6%96%99/2026/");
  assert.equal(canonicalListUri("a b/c+d", scoped), "s3://bucket/a%20b/c%2Bd/");
  // Idempotent: an already-canonical URI re-encodes to itself, not to a
  // double-encoded variant.
  const canonical = "s3://bucket/a%20b/c/";
  assert.equal(canonicalListUri(canonical, scoped), canonical);
  // Free-roaming connections keep their typed bucket in place.
  assert.equal(canonicalListUri("bucket/a b", { bucketScoped: false }), "s3://bucket/a%20b/");
  assert.equal(canonicalListUri("s3://other/a", { bucketScoped: false }), "s3://other/a/");
  // Roots and unknown-bucket transients pass through unchanged.
  assert.equal(canonicalListUri(TREE_ROOT, scoped), TREE_ROOT);
  assert.equal(canonicalListUri("", scoped), "");
  assert.equal(canonicalListUri("a/b", { bucketScoped: true, scopedBucket: "" }), "s3:/a/b/");
});
