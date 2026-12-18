import assert from "node:assert/strict";
import { test } from "node:test";
import { inlineUploadBytes, resolveUploadTarget, uploadDialogPrefill, uploadFile, uploadPathTarget, uploadTarget, uploadTargetDraft } from "./uploads.js";

test("folder targets preserve hierarchy, Unicode, reserved characters and the root folder", () => {
  assert.equal(uploadTarget("s3://bucket/base/", { name: "a #%.txt", webkitRelativePath: "资料/子目录/a #%.txt" }), "s3://bucket/base/%E8%B5%84%E6%96%99/%E5%AD%90%E7%9B%AE%E5%BD%95/a%20%23%25.txt");
  assert.equal(uploadTarget("s3:/base", { name: "plain.txt" }), "s3:/base/plain.txt");
  for (const path of ["../x", "root/../x", "/root/x", "root//x", "root/./x", "root/\\x", "root/\0x"]) {
    assert.throws(() => uploadTarget("s3://bucket/", { webkitRelativePath: path }), /Invalid upload path/);
  }
  assert.equal(uploadPathTarget("s3://bucket/base/", "screenshots/2026/09/26/a.png"), "s3://bucket/base/screenshots/2026/09/26/a.png");
});

test("upload dialog drafts strip the scheme and trailing slash", () => {
  assert.equal(uploadTargetDraft("s3://bucket/a%20b/"), "bucket/a%20b");
  assert.equal(uploadTargetDraft("s3:/资料/2026/"), "资料/2026");
  assert.equal(uploadTargetDraft("s3:/"), "");
});

test("upload targets resolve from the editable draft into encoded base URIs", () => {
  assert.equal(resolveUploadTarget("s3://bucket/base/", { bucketScoped: false }), "s3://bucket/base/");
  assert.equal(resolveUploadTarget("  /bucket/a b ", { bucketScoped: false }), "s3://bucket/a%20b/");
  assert.equal(resolveUploadTarget("资料/2026/子 目录", { bucketScoped: false }), "s3://%E8%B5%84%E6%96%99/2026/%E5%AD%90%20%E7%9B%AE%E5%BD%95/");
  assert.equal(resolveUploadTarget("bucket", { bucketScoped: false }), "s3://bucket/");
  // Bucket-scoped connections tolerate the pinned bucket in the draft and may
  // stay empty to target the bucket root; subfolders still emit the listing
  // form (bucket included) so the post-upload refresh recognizes the target.
  assert.equal(resolveUploadTarget("bucket/base/", { bucketScoped: true, scopedBucket: "bucket" }), "s3://bucket/base/");
  assert.equal(resolveUploadTarget("", { bucketScoped: true, scopedBucket: "bucket" }), "s3:/");
  // Free-roaming connections have no bucket to land in without a path.
  assert.equal(resolveUploadTarget("", { bucketScoped: false }), null);
  assert.equal(resolveUploadTarget(" / ", { bucketScoped: false }), null);
});

test("dialog prefill always names a bucket, including bucket-scoped roots", () => {
  assert.equal(uploadDialogPrefill("s3://bucket/a%20b/", { bucketScoped: false }), "bucket/a%20b");
  assert.equal(uploadDialogPrefill("s3://bucket/", { bucketScoped: false }), "bucket");
  // Bucket-scoped connections prepend the pinned name: at the bucket root the
  // box reads exactly the bucket name instead of coming up empty.
  assert.equal(uploadDialogPrefill("s3:/资料/2026/", { bucketScoped: true, scopedBucket: "mybucket" }), "mybucket/资料/2026");
  assert.equal(uploadDialogPrefill("s3:/", { bucketScoped: true, scopedBucket: "mybucket" }), "mybucket");
  // Without a known bucket name the plain draft is the best available seed.
  assert.equal(uploadDialogPrefill("s3:/", { bucketScoped: true, scopedBucket: "" }), "");
  assert.equal(uploadDialogPrefill("s3:/logs/", { bucketScoped: true, scopedBucket: "" }), "logs");
  // A key folder named like the bucket only strips once, keeping the folder.
  assert.equal(uploadDialogPrefill("s3:/mybucket", { bucketScoped: true, scopedBucket: "mybucket" }), "mybucket/mybucket");
  // Prefill and resolve round-trip to the intended target for both shapes.
  assert.equal(resolveUploadTarget(uploadDialogPrefill("s3:/", { bucketScoped: true, scopedBucket: "mybucket" }), { bucketScoped: true, scopedBucket: "mybucket" }), "s3:/");
  // Regression: the bucket-scoped subfolder round-trip must reproduce the
  // on-screen listing URI exactly, or the post-upload refresh (which compares
  // the resolved target with the current folder) silently never fires.
  assert.equal(resolveUploadTarget(uploadDialogPrefill("s3://mybucket/资料/2026/", { bucketScoped: true, scopedBucket: "mybucket" }), { bucketScoped: true, scopedBucket: "mybucket" }), "s3://mybucket/%E8%B5%84%E6%96%99/2026/");
  assert.equal(resolveUploadTarget(uploadDialogPrefill("s3://bucket/base/", { bucketScoped: false }), { bucketScoped: false }), "s3://bucket/base/");
});

test("small and empty files request a new version without bypassing overwrite protection", async () => {
  for (const size of [0, inlineUploadBytes]) {
    const file = new File([new Uint8Array(size)], "small.txt");
    let called = false;
    await uploadFile(file, { uri: "s3://bucket/small.txt", encodeBase64: (bytes) => Buffer.from(bytes).toString("base64"), invoke: async (method, params) => {
      assert.equal(method, "filesystem/write");
      assert.equal(params.overwrite, false);
      assert.equal(params.allowNewVersion, true);
      assert.equal(Buffer.from(params.dataBase64, "base64").length, size);
      called = true;
      return { success: true };
    } });
    assert.ok(called);
  }
});

test("streaming sends size, waits for bounded-window acknowledgements and storage completion", async () => {
  const file = new File([new Uint8Array(19 * 1024 * 1024 + 3)], "large.bin");
  let received = 0;
  let acknowledged = 0;
  let sealed = false;
  let polls = 0;
  const invoke = async (method, params) => {
    if (method.endsWith("/open")) {
      assert.equal(params.size, file.size);
      assert.equal(params.overwrite, false);
      return { channel: "test", windowBytes: 8 * 1024 * 1024 };
    }
    if (method.endsWith("/status")) {
      acknowledged = received;
      if (params.seal) { assert.equal(received, file.size); sealed = true; polls++; }
      return { processed: received, complete: sealed && polls > 1 };
    }
    assert.equal(method, "filesystem/upload/finish");
    assert.ok(sealed && polls > 1);
    return { success: true, versionId: "new-version" };
  };
  const result = await uploadFile(file, { uri: "s3://bucket/large.bin", invoke, sendBinary: async (channel, bytes) => {
    assert.equal(channel, "test");
    assert.ok(bytes.byteLength <= 1024 * 1024);
    received += bytes.byteLength;
    assert.ok(received - acknowledged <= 8 * 1024 * 1024);
  } });
  assert.equal(result.versionId, "new-version");
});

test("stream failures abort and never report successful completion", async () => {
  let aborted = false;
  await assert.rejects(uploadFile(new File([new Uint8Array(inlineUploadBytes + 1)], "file.bin"), {
    uri: "s3://bucket/file.bin", sendBinary: async () => { throw new Error("disconnected"); },
    invoke: async (method) => {
      if (method.endsWith("/open")) return { channel: "test" };
      assert.equal(method, "filesystem/upload/abort");
      aborted = true;
    },
  }), /disconnected/);
  assert.ok(aborted);
});

test("streaming supports hosts without crypto.randomUUID", async (context) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID");
  Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
  context.after(() => {
    if (descriptor) Object.defineProperty(globalThis.crypto, "randomUUID", descriptor);
    else delete globalThis.crypto.randomUUID;
  });
  const file = new File([new Uint8Array(inlineUploadBytes + 1)], "legacy.bin");
  await uploadFile(file, {
    uri: "s3://bucket/legacy.bin", sendBinary: async () => {},
    invoke: async (method, params) => {
      if (method.endsWith("/open")) {
        assert.match(params.uploadId, /^upload-\d+$/);
        return { channel: params.uploadId };
      }
      if (method.endsWith("/status")) return { processed: file.size, complete: true };
      assert.equal(method, "filesystem/upload/finish");
      return { success: true };
    },
  });
});

test("cancellation while waiting for storage aborts the active upload", async () => {
  const controller = new AbortController();
  let aborted = false;
  await assert.rejects(uploadFile(new File([new Uint8Array(inlineUploadBytes + 1)], "file.bin"), {
    uri: "s3://bucket/file.bin", signal: controller.signal, sendBinary: async () => {},
    invoke: async (method) => {
      if (method.endsWith("/open")) return { channel: "test" };
      if (method.endsWith("/status")) { controller.abort(); return { processed: 0, complete: false }; }
      assert.equal(method, "filesystem/upload/abort");
      aborted = true;
    },
  }), { name: "AbortError" });
  assert.ok(aborted);
});
