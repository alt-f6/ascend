"use client";

import { useSyncExternalStore } from "react";
import { COLLECTIONS, DB_SCHEMA_VERSION, migrate, recoveryExport, seedDB } from "./db";
import { createIndexedDBAdapter, type StorageAdapter, type StorageSnapshot } from "./storage";
import { findActiveRun, reconcileTimers } from "./exam-run";
import { normalizeText } from "./ids";
import type { Collection, DB, ExamRun } from "./types";

/**
 * Optimistic client store. Writes start immediately and commit atomically,
 * merging independent changes from other tabs against the last local baseline.
 */

type Listener = () => void;

let state: DB | null = null;
let baseline: DB | null = null;
let baselineRevision: string | null = null;
let savedActiveRun: ExamRun | undefined;
let generation = "";
let loadError: string | null = null;
let saveError: string | null = null;
let adapter: StorageAdapter | null = null;
const listeners = new Set<Listener>();
let saving: Promise<boolean> | null = null;
let channel: BroadcastChannel | null = null;
let started = false;
let replacing = false;

function emit() {
  for (const l of listeners) l();
}

function accept(snapshot: StorageSnapshot, db: DB) {
  state = baseline = db;
  savedActiveRun = findActiveRun(db);
  baselineRevision = snapshot.revision;
  generation = snapshot.generation;
  emit();
}

function handleFocus() {
  void refresh().then(() => mutate(reconcileTimers));
}

async function refresh() {
  if (!adapter || state !== baseline || replacing || saving) return;
  const revision = baselineRevision;
  try {
    const latest = await adapter.load();
    if (!latest.data || latest.revision === revision || state !== baseline || baselineRevision !== revision || replacing || saving) return;
    accept(latest, migrate(latest.data));
  } catch {
    // A failed read leaves the current snapshot intact. The next write still checks for conflicts.
  }
}

export async function initStore(custom?: StorageAdapter): Promise<void> {
  if (started) return;
  started = true;
  adapter = custom ?? createIndexedDBAdapter();
  try {
    const snapshot = await adapter.update((current) => {
      if (current.data?.schemaVersion === DB_SCHEMA_VERSION) return null;
      return { db: current.data ? migrate(current.data) : seedDB(), keys: COLLECTIONS };
    });
    accept(snapshot, migrate(snapshot.data));
  } catch (e) {
    loadError = (e as Error).message || "Failed to load local data";
    emit();
  }
  if (state && typeof window !== "undefined") {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("ascend-storage");
      channel.onmessage = () => void refresh();
    }
    window.addEventListener("focus", handleFocus);
    window.addEventListener("pagehide", () => void flush());
    window.addEventListener("beforeunload", (e) => {
      if (state === baseline) return;
      e.preventDefault();
      e.returnValue = true;
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void flush();
      else handleFocus();
    });
  }
  if (state) {
    mutate(reconcileTimers);
    await flush();
  }
}

function equal(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function changedRecords(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((id) => !equal(before[id], after[id]));
}

function mergeChanges(before: DB, after: DB, latest: DB, keys: readonly Collection[]): DB {
  // A new attempt and a concurrent key correction must be evaluated together.
  const changedQuestions = before.questions === after.questions ? [] : changedRecords(before.questions, after.questions);
  const changedAttempts = before.attempts === after.attempts ? [] : changedRecords(before.attempts, after.attempts);
  const remoteAttempts = changedQuestions.length ? changedRecords(before.attempts, latest.attempts) : [];
  if (changedAttempts.some((id) => {
    const qid = (after.attempts[id] ?? before.attempts[id]).questionId;
    return !equal(before.questions[qid], latest.questions[qid]);
  }) || remoteAttempts.some((id) => changedQuestions.includes((latest.attempts[id] ?? before.attempts[id]).questionId))) {
    throw new Error("Another tab changed the grading data for this question.");
  }
  const merged = { ...latest };
  for (const key of keys) {
    const original = before[key] as Record<string, unknown>;
    const local = after[key] as Record<string, unknown>;
    const remote = latest[key] as Record<string, unknown>;
    const result = { ...remote };
    const changed = changedRecords(original, local);
    for (const id of changed) {
      if (!equal(original[id], remote[id]) && !equal(local[id], remote[id]))
        throw new Error(`Another tab changed the same record in ${key}.`);
      if (Object.hasOwn(local, id)) Object.defineProperty(result, id, { value: local[id], enumerable: true, configurable: true, writable: true });
      else delete result[id];
    }
    if (key === "vocab") {
      const words = Object.values(result as DB["vocab"]);
      if (changed.some((id) => {
        const w = after.vocab[id];
        const name = normalizeText(w?.word);
        return w && name !== normalizeText(before.vocab[id]?.word)
          && words.some((other) => other.id !== id && normalizeText(other.word) === name);
      }))
        throw new Error("Another tab added the same vocabulary word.");
    }
    Object.assign(merged, { [key]: result });
  }
  return merged;
}

function dropUncommittedRun(db: DB, runId: string): DB {
  const moduleIds = new Set(Object.values(db.sessions).filter((s) => s.examRunId === runId).map((s) => s.id));
  if (Object.values(db.attempts).some((a) => moduleIds.has(a.sessionId)))
    throw new Error("Another tab started a practice test. This tab still has unsaved attempts.");
  const examRuns = { ...db.examRuns };
  delete examRuns[runId];
  const sessions = Object.fromEntries(Object.entries(db.sessions).filter(([id]) => !moduleIds.has(id)));
  return { ...db, examRuns, sessions };
}

async function savePending(): Promise<boolean> {
  let adoptedRun = false;
  try {
    while (state && baseline && adapter && state !== baseline) {
      const before = baseline;
      const after = state;
      let desired = after;
      let discardedRunId: string | undefined;
      const snapshot = await adapter.update((latest) => {
        if (!latest.data || latest.generation !== generation || latest.data.schemaVersion !== DB_SCHEMA_VERSION)
          throw new Error("The saved database was replaced or updated by another version of Ascend.");
        const sameRevision = latest.revision === baselineRevision;
        const current = sameRevision ? before : migrate(latest.data);
        const localRun = findActiveRun(after);
        const remoteRun = findActiveRun(current);
        // Only the losing start is discarded. Merge unrelated edits in this same transaction.
        if (localRun && remoteRun && localRun.id !== remoteRun.id && !Object.hasOwn(before.examRuns, localRun.id)) {
          discardedRunId = localRun.id;
          desired = dropUncommittedRun(after, discardedRunId);
        }
        const keys = COLLECTIONS.filter((k) => before[k] !== desired[k]);
        const db = sameRevision ? desired : mergeChanges(before, desired, current, keys);
        if (Object.values(db.examRuns).filter((r) => r.status === "in_progress").length > 1)
          throw new Error("Another tab already started a practice test.");
        return keys.length ? { db, keys } : null;
      });
      const committed = snapshot.data as unknown as DB;
      saveError = null;
      savedActiveRun = findActiveRun(committed);
      if (state === after) state = committed;
      else if (discardedRunId) state = dropUncommittedRun(state, discardedRunId);
      if (discardedRunId) adoptedRun = true;
      baseline = state === committed ? committed : desired;
      baselineRevision = baseline === committed || committed === desired ? snapshot.revision : null;
      channel?.postMessage(snapshot.revision);
      emit();
    }
    return !adoptedRun;
  } catch (e) {
    saveError = (e as Error).message || "Could not save to IndexedDB.";
    emit();
    return false;
  }
}

/** Abandon unsaved local changes and continue from the committed database (after a save conflict). */
export async function discardUnsaved(): Promise<void> {
  if (!adapter || replacing) return;
  if (saving) await saving;
  const latest = await adapter.load();
  if (!latest.data) return;
  saveError = null;
  accept(latest, migrate(latest.data));
}

export function flush(): Promise<boolean> {
  if (saving) return saving;
  if (state === baseline) return Promise.resolve(true);
  saving = savePending().finally(() => { saving = null; });
  return saving;
}

export function getDB(): DB | null {
  return state;
}

export async function getRecoveryDownload(): Promise<{ name: string; text: string }> {
  if (!adapter) throw new Error("Local storage is unavailable.");
  const snapshot = await adapter.load();
  if (!state || !snapshot.data) throw new Error("Could not verify the saved practice test.");
  const saved = migrate(snapshot.data);
  const sealed = findActiveRun(state) || findActiveRun(saved);
  return {
    name: sealed ? "ascend-unsaved-responses.json" : "ascend-unsaved-backup.json",
    text: recoveryExport(state, saved),
  };
}

export function mutate(fn: (db: DB) => DB): DB | null {
  if (!state || replacing) return null;
  const prev = state;
  const next = fn(prev);
  if (next === prev) return prev;
  state = next;
  emit();
  if (!saveError) void flush();
  return next;
}

/** Replace the whole database (backup restore). */
export async function replaceDB(db: DB): Promise<void> {
  if (!adapter || replacing) throw new Error("Local storage is unavailable for replacement.");
  replacing = true;
  try {
    if (!await flush()) throw new Error(saveError ?? "Unsaved changes");
    const snapshot = await adapter.update((latest) => {
      if (latest.revision !== baselineRevision || latest.generation !== generation)
        throw new Error("Another tab changed the database. Reopen Settings and try again.");
      return { db: reconcileTimers(db), keys: COLLECTIONS, replace: true };
    });
    saveError = null;
    accept(snapshot, snapshot.data as unknown as DB);
    channel?.postMessage(snapshot.revision);
  } finally {
    replacing = false;
    void refresh();
  }
}

function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDB(): DB | null {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => null,
  );
}

export function useLoadError(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => loadError,
    () => null,
  );
}

export function useSaveError(): string | null {
  return useSyncExternalStore(subscribe, () => saveError, () => null);
}

export function useSavedActiveRun(): ExamRun | undefined {
  return useSyncExternalStore(subscribe, () => savedActiveRun, () => undefined);
}

/** For tests only. */
export function __resetStore() {
  state = baseline = null;
  baselineRevision = null;
  savedActiveRun = undefined;
  generation = "";
  loadError = null;
  saveError = null;
  adapter = null;
  started = false;
  saving = null;
  replacing = false;
}
