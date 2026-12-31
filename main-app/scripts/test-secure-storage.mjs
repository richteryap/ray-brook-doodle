import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const accountPath = path.resolve(__dirname, "../src/app/(main)/account.tsx");

// Stub React Native / Expo modules so Node can import the exact production secureStorage.ts.
const STUB_MAP = new Map([
  [
    "react-native",
    "export const Platform = { OS: 'android' };",
  ],
  [
    "expo-secure-store",
    [
      "export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;",
      "export async function getItemAsync() { return null; }",
      "export async function setItemAsync() {}",
      "export async function deleteItemAsync() {}",
    ].join("\n"),
  ],
  [
    "@react-native-async-storage/async-storage",
    "export default { getItem: async () => null, removeItem: async () => {} };",
  ],
]);

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (STUB_MAP.has(specifier)) {
      return { url: `stub:${specifier}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("stub:")) {
      const key = url.slice("stub:".length);
      return { format: "module", source: STUB_MAP.get(key), shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const {
  CHUNK_SIZE,
  createChunkedSecureStorage,
  splitUtf8Chunks,
  toSecureKey,
} = await import("../src/lib/secureStorage.ts");

function createMemoryDrivers({ failSecureSet = false } = {}) {
  const secure = new Map();
  const legacy = new Map();
  const writeOrder = [];
  const deletedSecure = [];

  const secureDriver = {
    async getItem(key) {
      return secure.has(key) ? secure.get(key) : null;
    },
    async setItem(key, value) {
      if (failSecureSet) {
        throw new Error("Simulated Keystore failure");
      }
      writeOrder.push(key);
      secure.set(key, value);
    },
    async removeItem(key) {
      deletedSecure.push(key);
      secure.delete(key);
    },
  };

  const legacyDriver = {
    async getItem(key) {
      return legacy.has(key) ? legacy.get(key) : null;
    },
    async removeItem(key) {
      legacy.delete(key);
    },
  };

  return { secure, legacy, writeOrder, deletedSecure, secureDriver, legacyDriver };
}

test("1. Small and multi-chunk UTF-8 values (including CJK & emoji boundaries) round-trip losslessly", async () => {
  const { secure, secureDriver, legacyDriver } = createMemoryDrivers();
  const storage = createChunkedSecureStorage(secureDriver, legacyDriver);

  await storage.setItem("small_key", "abc-123");
  assert.equal(await storage.getItem("small_key"), "abc-123");

  await storage.setItem("empty_key", "");
  assert.equal(await storage.getItem("empty_key"), "");

  // Force multi-byte 3B (日) and 4B (🎬) characters to land directly across 1800-byte boundaries.
  const payload = `${"a".repeat(1799)}🎬${"b".repeat(1798)}日本語テスト${"c".repeat(1800)}🚀${"z".repeat(400)}`;
  assert.ok(Buffer.byteLength(payload, "utf8") > 5000);

  const chunks = splitUtf8Chunks(payload, CHUNK_SIZE);
  assert.ok(chunks.length >= 4);
  for (const chunk of chunks) {
    assert.ok(Buffer.byteLength(chunk, "utf8") <= CHUNK_SIZE);
  }
  assert.equal(chunks.join(""), payload);

  await storage.setItem("session_key", payload);
  assert.equal(await storage.getItem("session_key"), payload);

  for (const [k, v] of secure.entries()) {
    assert.match(k, /^[a-zA-Z0-9._-]+$/);
    assert.ok(Buffer.byteLength(v, "utf8") <= CHUNK_SIZE);
  }
});

test("2. Atomic commit ordering writes chunks before count and deletes stale tail chunks on shrink", async () => {
  const { secure, writeOrder, deletedSecure, secureDriver, legacyDriver } =
    createMemoryDrivers();
  const storage = createChunkedSecureStorage(secureDriver, legacyDriver, 100);

  await storage.setItem("tok", "x".repeat(350)); // 4 chunks: 0, 1, 2, 3
  assert.deepEqual(writeOrder, [
    "tok.__chunk_0",
    "tok.__chunk_1",
    "tok.__chunk_2",
    "tok.__chunk_3",
    "tok.__chunks",
  ]);
  assert.equal(secure.get("tok.__chunks"), "4");

  writeOrder.length = 0;
  deletedSecure.length = 0;

  await storage.setItem("tok", "short"); // Shrinks from 4 chunks to 1 chunk
  assert.deepEqual(writeOrder, ["tok.__chunk_0", "tok.__chunks"]);
  assert.deepEqual(deletedSecure, [
    "tok.__chunk_1",
    "tok.__chunk_2",
    "tok.__chunk_3",
  ]);
  assert.equal(await storage.getItem("tok"), "short");
  assert.equal(secure.has("tok.__chunk_1"), false);
  assert.equal(secure.has("tok.__chunk_2"), false);
  assert.equal(secure.has("tok.__chunk_3"), false);
});

test("3. Lazy zero-logout migration moves AsyncStorage value and preserves it on transient SecureStore failure", async () => {
  const ok = createMemoryDrivers();
  const okStorage = createChunkedSecureStorage(ok.secureDriver, ok.legacyDriver);
  ok.legacy.set("sb-proj-auth-token", "legacy-jwt-token");

  const migrated = await okStorage.getItem("sb-proj-auth-token");
  assert.equal(migrated, "legacy-jwt-token");
  assert.equal(ok.legacy.has("sb-proj-auth-token"), false);
  assert.equal(ok.secure.get("sb-proj-auth-token.__chunks"), "1");
  assert.equal(ok.secure.get("sb-proj-auth-token.__chunk_0"), "legacy-jwt-token");

  const failing = createMemoryDrivers({ failSecureSet: true });
  const failingStorage = createChunkedSecureStorage(
    failing.secureDriver,
    failing.legacyDriver
  );
  failing.legacy.set("sb-proj-auth-token", "still-logged-in");

  const fallback = await failingStorage.getItem("sb-proj-auth-token");
  assert.equal(fallback, "still-logged-in");
  assert.equal(failing.legacy.get("sb-proj-auth-token"), "still-logged-in");
});

test("4. removeItem wipes chunks, count, and legacy key; toSecureKey sanitizes disallowed characters", async () => {
  const { secure, legacy, secureDriver, legacyDriver } = createMemoryDrivers();
  const storage = createChunkedSecureStorage(secureDriver, legacyDriver, 10);

  const rawKey = "sb:auth/token@user+1";
  const safeBase = toSecureKey(rawKey);
  assert.match(safeBase, /^[a-zA-Z0-9._-]+$/);

  legacy.set(rawKey, "legacy");
  await storage.setItem(rawKey, "0123456789abcdef");
  assert.equal(secure.size, 3); // chunk_0, chunk_1, __chunks
  assert.equal(legacy.has(rawKey), false);

  legacy.set(rawKey, "stale-legacy");
  await storage.removeItem(rawKey);
  assert.equal(secure.size, 0);
  assert.equal(legacy.size, 0);
  assert.equal(await storage.getItem(rawKey), null);
});

test("5. Mobile CSV formula sanitizer regex in account.tsx matches web parity", () => {
  const source = fs.readFileSync(accountPath, "utf8");
  const match = source.match(/if \(\/([^/]+)\/\.test\(str\)\)/);
  assert.ok(match, "Expected formula sanitizer regex in account.tsx");
  const formulaRegex = new RegExp(match[1]);

  const sanitizeCsvField = (val) => {
    if (val === null || val === undefined) return '""';
    let str = String(val);
    if (formulaRegex.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  };

  assert.equal(sanitizeCsvField(" =SUM(A1)"), `"' =SUM(A1)"`);
  assert.equal(sanitizeCsvField("\n=cmd"), `"'\n=cmd"`);
  assert.equal(sanitizeCsvField("\u00A0@import"), `"'\u00A0@import"`);
  assert.equal(sanitizeCsvField("|cmd"), `"'|cmd"`);
  assert.equal(sanitizeCsvField("Steins;Gate"), `"Steins;Gate"`);
  assert.equal(sanitizeCsvField("86 -Eighty Six-"), `"86 -Eighty Six-"`);
  assert.equal(sanitizeCsvField("Spy x Family | Part 2"), `"Spy x Family | Part 2"`);
});
