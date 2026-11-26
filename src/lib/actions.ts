"use client";

import { createSession, sessionFromSet } from "./session";
import { reconcileTimers } from "./exam-run";
import { mutate, getDB } from "./store";
import type { SetMode } from "./types";

/** Start (or resume) a session for a practice set. Returns the session id. */
export function startSetSession(setId: string, timed: boolean): string | null {
  const db = mutate(reconcileTimers);
  const set = db?.sets[setId];
  if (!db || !set) return null;
  const existing = Object.values(db.sessions).find((s) => s.setId === setId && s.status === "in_progress");
  if (existing) return existing.id;
  const questionIds = set.questionIds.filter((id) => db.questions[id] && !db.questions[id].invalidated);
  if (questionIds.length === 0) return null;
  const s = sessionFromSet({ ...set, questionIds }, timed);
  mutate((d) => ({ ...d, sessions: { ...d.sessions, [s.id]: s } }));
  return getDB()?.sessions[s.id] ? s.id : null;
}

export function startCustomSession(params: {
  title: string;
  questionIds: string[];
  mode: SetMode;
  kind: "custom" | "mistakes";
  timeLimitMinutes: number | null;
}): string | null {
  const db = getDB();
  if (!db) return null;
  const questionIds = params.questionIds.filter((id) => db.questions[id] && !db.questions[id].invalidated);
  if (questionIds.length === 0) return null;
  const s = createSession({ ...params, questionIds, setId: null, timed: params.timeLimitMinutes !== null });
  mutate((d) => ({ ...d, sessions: { ...d.sessions, [s.id]: s } }));
  return getDB()?.sessions[s.id] ? s.id : null;
}

export function discardSession(id: string) {
  mutate((db) => {
    const d = reconcileTimers(db);
    const s = d.sessions[id];
    if (!s || s.status !== "in_progress") return d;
    const sessions = { ...d.sessions };
    delete sessions[id];
    return { ...d, sessions };
  });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function downloadText(filename: string, text: string, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
