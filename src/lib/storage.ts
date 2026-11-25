import { createStore, getMany } from "idb-keyval";
import { COLLECTIONS } from "./db";
import { uid } from "./ids";
import type { Collection, DB } from "./types";

/**
 * Persistence abstraction. The app only talks to this interface, so the
 * IndexedDB implementation can later be swapped for a PostgreSQL-backed API.
 * Each collection is stored under its own key to keep writes small.
 */
export interface StorageAdapter {
  load(): Promise<StorageSnapshot>;
  update(change: (current: StorageSnapshot) => StorageWrite | null): Promise<StorageSnapshot>;
}

export interface StorageSnapshot {
  data: Record<string, unknown> | null;
  revision: string;
  generation: string;
}

interface StorageWrite {
  db: DB;
  keys: readonly Collection[];
  replace?: boolean;
}

const REVISION = "__ascendRevision";
const GENERATION = "__ascendGeneration";
const DB_KEYS = ["schemaVersion", ...COLLECTIONS] as const;
const KEYS = [...DB_KEYS, REVISION, GENERATION] as const;

function fromValues(values: unknown[]): StorageSnapshot {
  const data: Record<string, unknown> = {};
  DB_KEYS.forEach((k, i) => {
    if (values[i] !== undefined) data[k] = values[i];
  });
  const [revision, generation] = values.slice(DB_KEYS.length);
  return {
    data: Object.keys(data).length ? data : null,
    revision: typeof revision === "string" ? revision : "",
    generation: typeof generation === "string" ? generation : "",
  };
}

function nextSnapshot(current: StorageSnapshot, write: StorageWrite): StorageSnapshot {
  return {
    data: write.db as unknown as Record<string, unknown>,
    revision: uid(),
    generation: write.replace ? uid() : current.generation,
  };
}

export function createIndexedDBAdapter(): StorageAdapter {
  const store = createStore("ascend", "kv");
  return {
    async load() {
      return fromValues(await getMany<unknown>([...KEYS], store));
    },
    update(change) {
      return store("readwrite", (objectStore) => new Promise<StorageSnapshot>((resolve, reject) => {
        const tx = objectStore.transaction;
        let result: StorageSnapshot;
        let failure: unknown;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Local storage transaction aborted"));
        const values: unknown[] = [];
        let pending: number = KEYS.length;
        KEYS.forEach((key, i) => {
          const request = objectStore.get(key);
          request.onsuccess = () => {
            values[i] = request.result;
            if (--pending !== 0) return;
            try {
              const current = fromValues(values);
              const write = change(current);
              result = write ? nextSnapshot(current, write) : current;
              if (!write) return;
              objectStore.put(write.db.schemaVersion, "schemaVersion");
              objectStore.put(result.revision, REVISION);
              objectStore.put(result.generation, GENERATION);
              for (const k of write.keys) objectStore.put(write.db[k], k);
            } catch (e) {
              failure = e;
              tx.abort();
            }
          };
        });
      }));
    },
  };
}

export function createMemoryAdapter(initial: Record<string, unknown> | null = null): StorageAdapter & { data: Record<string, unknown> | null } {
  let snapshot: StorageSnapshot = { data: initial ? structuredClone(initial) : null, revision: "", generation: "" };
  const self = {
    get data() { return snapshot.data; },
    async load() {
      return structuredClone(snapshot);
    },
    async update(change: Parameters<StorageAdapter["update"]>[0]) {
      const current = structuredClone(snapshot);
      const write = change(current);
      if (!write) return current;
      const next = nextSnapshot(current, write);
      const data = { ...current.data, schemaVersion: write.db.schemaVersion };
      for (const k of write.keys) Object.assign(data, { [k]: structuredClone(write.db[k]) });
      snapshot = { ...next, data };
      return { ...next };
    },
  };
  return self;
}
