import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export const CHUNK_SIZE = 1800;

export interface SecureStoreDriver {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

export interface LegacyStorageDriver {
  getItem: (key: string) => Promise<string | null>;
  removeItem: (key: string) => Promise<void>;
}

export interface AsyncStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

/**
 * Normalizes arbitrary keys to the character set allowed by expo-secure-store
 * ([a-zA-Z0-9._-]).
 */
export function toSecureKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9.-]/g, (ch) => {
    const codePoint = ch.codePointAt(0) ?? 0;
    return `_${codePoint.toString(16)}_`;
  });
}

function utf8ByteLength(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

/**
 * Splits a string into chunks that each fit within `maxBytes` UTF-8 bytes
 * without breaking UTF-16 surrogate pairs.
 */
export function splitUtf8Chunks(
  value: string,
  maxBytes: number = CHUNK_SIZE
): string[] {
  if (value.length === 0) return [""];

  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const ch of value) {
    const chBytes = utf8ByteLength(ch);
    if (currentBytes + chBytes > maxBytes && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

function parseChunkCount(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const count = parseInt(raw, 10);
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

export function createChunkedSecureStorage(
  secureDriver: SecureStoreDriver,
  legacyDriver: LegacyStorageDriver,
  chunkSize: number = CHUNK_SIZE
): AsyncStorageAdapter {
  const countKeyFor = (base: string) => `${base}.__chunks`;
  const chunkKeyFor = (base: string, index: number) => `${base}.__chunk_${index}`;

  const deleteSecureChunks = async (base: string, count: number | null) => {
    const tasks: Promise<void>[] = [];
    if (count !== null) {
      for (let i = 0; i < count; i += 1) {
        tasks.push(secureDriver.removeItem(chunkKeyFor(base, i)).catch(() => {}));
      }
    }
    tasks.push(secureDriver.removeItem(countKeyFor(base)).catch(() => {}));
    await Promise.all(tasks);
  };

  const setItem = async (key: string, value: string): Promise<void> => {
    const base = toSecureKey(key);
    const prevCount = parseChunkCount(await secureDriver.getItem(countKeyFor(base)));
    const chunks = splitUtf8Chunks(value, chunkSize);

    // Commit chunk payloads before updating the chunk count for atomic overwrites.
    for (let i = 0; i < chunks.length; i += 1) {
      await secureDriver.setItem(chunkKeyFor(base, i), chunks[i]);
    }
    await secureDriver.setItem(countKeyFor(base), String(chunks.length));

    if (prevCount !== null && prevCount > chunks.length) {
      for (let i = chunks.length; i < prevCount; i += 1) {
        await secureDriver.removeItem(chunkKeyFor(base, i)).catch(() => {});
      }
    }

    await legacyDriver.removeItem(key).catch(() => {});
  };

  const getItem = async (key: string): Promise<string | null> => {
    const base = toSecureKey(key);
    const count = parseChunkCount(await secureDriver.getItem(countKeyFor(base)));

    if (count !== null) {
      const parts: string[] = [];
      let corrupted = false;

      for (let i = 0; i < count; i += 1) {
        const part = await secureDriver.getItem(chunkKeyFor(base, i));
        if (part === null) {
          corrupted = true;
          break;
        }
        parts.push(part);
      }

      if (!corrupted) {
        return parts.join("");
      }

      await deleteSecureChunks(base, count);
    }

    const legacyValue = await legacyDriver.getItem(key);
    if (legacyValue !== null) {
      try {
        await setItem(key, legacyValue);
      } catch {
        // Keep legacy AsyncStorage value intact so existing users are never logged out.
      }
      return legacyValue;
    }

    return null;
  };

  const removeItem = async (key: string): Promise<void> => {
    const base = toSecureKey(key);
    const count = parseChunkCount(
      await secureDriver.getItem(countKeyFor(base)).catch(() => null)
    );
    await deleteSecureChunks(base, count);
    await legacyDriver.removeItem(key).catch(() => {});
  };

  return { getItem, setItem, removeItem };
}

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const nativeChunkedStorage = createChunkedSecureStorage(
  {
    getItem: (key) => SecureStore.getItemAsync(key, SECURE_OPTIONS),
    setItem: (key, value) => SecureStore.setItemAsync(key, value, SECURE_OPTIONS),
    removeItem: (key) => SecureStore.deleteItemAsync(key, SECURE_OPTIONS),
  },
  {
    getItem: (key) => AsyncStorage.getItem(key),
    removeItem: (key) => AsyncStorage.removeItem(key),
  }
);

export const secureStorage: AsyncStorageAdapter = {
  getItem: (key: string) => {
    if (Platform.OS === "web") {
      if (typeof window === "undefined") return Promise.resolve(null);
      return Promise.resolve(window.localStorage.getItem(key));
    }
    return nativeChunkedStorage.getItem(key);
  },
  setItem: (key: string, value: string) => {
    if (Platform.OS === "web") {
      if (typeof window === "undefined") return Promise.resolve();
      window.localStorage.setItem(key, value);
      return Promise.resolve();
    }
    return nativeChunkedStorage.setItem(key, value);
  },
  removeItem: (key: string) => {
    if (Platform.OS === "web") {
      if (typeof window === "undefined") return Promise.resolve();
      window.localStorage.removeItem(key);
      return Promise.resolve();
    }
    return nativeChunkedStorage.removeItem(key);
  },
};

export const getSecureValue = (key: string) => secureStorage.getItem(key);
export const setSecureValue = (key: string, value: string) =>
  secureStorage.setItem(key, value);
export const deleteSecureValue = (key: string) => secureStorage.removeItem(key);
