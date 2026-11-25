import { describe, expect, it } from "vitest";
import { schedule, newSrsState, statusFromSrs, isDue, recordVocabReview, vocabReviewQueue } from "@/lib/srs";
import { createBackup, DB_SCHEMA_VERSION, emptyDB, migrate, parseBackup, seedDB } from "@/lib/db";
import { vocabFromItem } from "@/lib/importer";
import { sessionFromSet, submitSession, updateResponse } from "@/lib/session";
import { createMemoryAdapter } from "@/lib/storage";
import { __resetStore, flush, getDB, initStore, mutate, replaceDB } from "@/lib/store";
import { dbWithSet } from "./helpers";

const T0 = new Date("2026-11-01T10:00:00Z");
const DAY = 86_400_000;

describe("vocabulary scheduling", () => {
  it("new card: good → 1 day, then 3 days, then grows by ease", () => {
    let s = schedule(newSrsState(T0), "good", T0);
    expect(s.intervalDays).toBe(1);
    expect(new Date(s.due).getTime() - T0.getTime()).toBe(DAY);
    s = schedule(s, "good", new Date(s.due));
    expect(s.intervalDays).toBe(3);
    s = schedule(s, "good", new Date(s.due));
    expect(s.intervalDays).toBe(7.5);
  });
  it("again resets and relearns in 10 minutes, counting a lapse", () => {
    let s = schedule(newSrsState(T0), "good", T0);
    s = schedule(s, "again", T0);
    expect(s.reps).toBe(0);
    expect(s.lapses).toBe(1);
    expect(new Date(s.due).getTime() - T0.getTime()).toBe(10 * 60_000);
    expect(s.ease).toBeCloseTo(2.3);
  });
  it("easy grows faster than good; ease is clamped", () => {
    const e = schedule(newSrsState(T0), "easy", T0);
    expect(e.intervalDays).toBe(4);
    let s = newSrsState(T0);
    for (let i = 0; i < 20; i++) s = schedule(s, "again", T0);
    expect(s.ease).toBe(1.3);
  });
  it("derives status and due-ness", () => {
    const s0 = newSrsState(T0);
    expect(statusFromSrs(s0)).toBe("unknown");
    const s1 = schedule(s0, "good", T0);
    expect(statusFromSrs(s1)).toBe("learning");
    expect(isDue(s1, T0)).toBe(false);
    expect(isDue(s1, new Date(T0.getTime() + DAY))).toBe(true);
    expect(statusFromSrs({ ...s1, intervalDays: 30 })).toBe("mastered");
  });
  it("keeps Again off the queue until due and round-trips review history", () => {
    const word = vocabFromItem({ word: "lucid" }, T0);
    const other = vocabFromItem({ word: "terse" }, T0);
    const db = emptyDB();
    db.vocab = { [word.id]: word, [other.id]: other };
    db.settings.dailyNewWords = 1;
    expect(vocabReviewQueue(db, T0)).toEqual([word.id]);
    const next = recordVocabReview(db, word.id, "again", "en_meaning", 800, T0);
    const beforeDue = new Date(T0.getTime() + 599_999);
    expect(vocabReviewQueue(next, beforeDue)).toEqual([]);
    expect(recordVocabReview(next, word.id, "good", "en_meaning", 100, beforeDue)).toBe(next);
    const backup = parseBackup(createBackup(next));
    expect(backup.ok).toBe(true);
    if (!backup.ok) return;
    expect(Object.values(backup.db.vocabReviews)).toEqual(Object.values(next.vocabReviews));
    expect(vocabReviewQueue(backup.db, new Date(T0.getTime() + 600_000))).toEqual([word.id]);
  });
});

describe("backup and restore", () => {
  it("round-trips the full database", () => {
    const db = dbWithSet();
    const r = parseBackup(createBackup(db));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.db).toEqual(db);
      expect(r.summary.questions).toBe(3);
    }
  });
  it("rejects non-backups and invalid JSON", () => {
    expect(parseBackup("nope").ok).toBe(false);
    expect(parseBackup(JSON.stringify({ hello: 1 })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ app: "ascend", backupVersion: 1, exportedAt: "", data: { schemaVersion: 999, settings: {} } })).ok).toBe(false);
  });
  it("migrates partial/older data without dropping records", () => {
    const db = migrate({ settings: { examDate: "2026-12-05" }, vocab: { w1: { id: "w1" } } });
    expect(db.schemaVersion).toBe(DB_SCHEMA_VERSION);
    expect(db.vocab.w1).toBeDefined();
    expect(db.questions).toEqual({});
    expect(db.settings.targets.total).toBe(1500);
  });
  it("migrates v1 deadlines and preserves submitted attempts, drafts, and nested settings", () => {
    const db = dbWithSet();
    const started = sessionFromSet(db.sets.set1, true);
    const finished = sessionFromSet(db.sets.set1, true);
    db.sessions = { [started.id]: updateResponse(started, "q1", { answer: "B" }), [finished.id]: finished };
    const submitted = submitSession(db, finished.id);
    const old = JSON.parse(JSON.stringify(submitted));
    old.schemaVersion = 1;
    old.settings.targets = { total: 1520 };
    for (const id of Object.keys(old.sessions)) delete old.sessions[id].deadlineAt;
    const restored = parseBackup(JSON.stringify({ app: "ascend", backupVersion: 1, exportedAt: T0.toISOString(), data: old }));
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.db.sessions[started.id].deadlineAt).toBe(started.deadlineAt);
    expect(restored.db.sessions[started.id].responses.q1.answer).toBe("B");
    expect(restored.db.attempts).toEqual(submitted.attempts);
    expect(restored.db.settings.targets).toEqual({ total: 1520, math: 790, rw: 710 });
  });
  it("rejects malformed records even when the backup envelope and collection shapes look valid", () => {
    const raw = JSON.parse(createBackup(dbWithSet()));
    raw.data.questions.q1 = { ...raw.data.questions.q1, tags: null };
    expect(parseBackup(JSON.stringify(raw))).toMatchObject({ ok: false, error: expect.stringContaining("questions.q1.tags") });
    const rogue = JSON.parse(createBackup(dbWithSet()));
    rogue.data.questions.duplicate = rogue.data.questions.q1;
    expect(parseBackup(JSON.stringify(rogue))).toMatchObject({ ok: false, error: expect.stringContaining("identifier") });
  });
  it("seed contains only confirmed data", () => {
    const db = seedDB();
    expect(Object.keys(db.attempts)).toHaveLength(0);
    expect(Object.keys(db.vocab)).toHaveLength(0);
    expect(db.settings.officialScores).toEqual({ total: 1320, math: 670, rw: 650 });
    expect(db.historical.hist_nos.verified).toBe(false);
    expect(emptyDB().settings.examDate).toBe("2026-12-05");
  });
});

describe("store persistence", () => {
  it("seeds on first load and persists only dirty collections", async () => {
    __resetStore();
    const adapter = createMemoryAdapter();
    await initStore(adapter);
    expect(getDB()?.settings.officialScores.total).toBe(1320);
    mutate((db) => ({ ...db, settings: { ...db.settings, dailyStudyMinutes: 90 } }));
    await flush();
    expect((adapter.data?.settings as { dailyStudyMinutes: number }).dailyStudyMinutes).toBe(90);
    __resetStore();
    await initStore(adapter);
    expect(getDB()?.settings.dailyStudyMinutes).toBe(90);
  });
  it("merges stale edits on separate records and refuses to overwrite the same record", async () => {
    __resetStore();
    const adapter = createMemoryAdapter();
    await initStore(adapter);
    await adapter.update(({ data }) => ({ db: { ...migrate(data), settings: { ...migrate(data).settings, dailyNewWords: 23 } }, keys: ["settings"] }));
    mutate((db) => ({ ...db, settings: { ...db.settings, dailyStudyMinutes: 80 } }));
    expect(await flush()).toBe(true);
    expect(getDB()?.settings).toMatchObject({ dailyNewWords: 23, dailyStudyMinutes: 80 });
    await adapter.update(({ data }) => ({ db: { ...migrate(data), settings: { ...migrate(data).settings, dailyStudyMinutes: 70 } }, keys: ["settings"] }));
    mutate((db) => ({ ...db, settings: { ...db.settings, dailyStudyMinutes: 110 } }));
    expect(await flush()).toBe(false);
    expect(getDB()?.settings.dailyStudyMinutes).toBe(110);
    expect(migrate(adapter.data).settings.dailyStudyMinutes).toBe(70);
  });
  it("retains pending changes after a failed write and keeps the previous data after a failed restore", async () => {
    __resetStore();
    const adapter = createMemoryAdapter();
    let fail = false;
    await initStore({
      load: adapter.load,
      update: (fn) => fail ? Promise.reject(new Error("Disk full")) : adapter.update(fn),
    });
    fail = true;
    mutate((db) => ({ ...db, settings: { ...db.settings, dailyNewWords: 24 } }));
    expect(await flush()).toBe(false);
    expect(migrate(adapter.data).settings.dailyNewWords).toBe(15);
    fail = false;
    expect(await flush()).toBe(true);
    fail = true;
    await expect(replaceDB(emptyDB())).rejects.toThrow("Disk full");
    expect(migrate(adapter.data).settings.dailyNewWords).toBe(24);
    expect(getDB()?.settings.dailyNewWords).toBe(24);
  });
  it("does not let a stale tab write over an explicitly restored database", async () => {
    __resetStore();
    const adapter = createMemoryAdapter();
    await initStore(adapter);
    const restored = dbWithSet();
    await adapter.update(() => ({ db: restored, keys: ["sets", "questions", "settings"], replace: true }));
    mutate((db) => ({ ...db, settings: { ...db.settings, dailyNewWords: 55 } }));
    expect(await flush()).toBe(false);
    expect(migrate(adapter.data).settings.dailyNewWords).toBe(15);
    expect(migrate(adapter.data).sets).toEqual(restored.sets);
  });
});
