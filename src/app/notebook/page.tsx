"use client";

import { useState } from "react";
import { NotebookPen, Plus, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Chip, Empty, Page, PageHeader } from "@/components/bits";
import { Markdown } from "@/components/markdown";
import { mutate, useDB } from "@/lib/store";
import { uid, formatDate } from "@/lib/ids";
import { DOMAINS, SECTION_NAMES, SKILLS, skillLabel, type SectionId } from "@/lib/taxonomy";
import { NOTE_KIND_LABELS, type NoteKind, type NotebookEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

const NONE = "__none";
const ALL = "__all";

export default function Notebook() {
  const db = useDB()!;
  const [selected, setSelected] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<string>(ALL); // section:<id> | folder:<name> | fav | kind:<k>
  const [confirmDel, setConfirmDel] = useState(false);

  const notes = Object.values(db.notes).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const folders = Array.from(new Set(notes.map((n) => n.folder).filter(Boolean)));
  const filtered = notes.filter((n) => {
    if (group === "fav" && !n.favorite) return false;
    if (group.startsWith("section:") && n.section !== group.slice(8)) return false;
    if (group.startsWith("folder:") && n.folder !== group.slice(7)) return false;
    if (group.startsWith("kind:") && n.kind !== group.slice(5)) return false;
    if (q) {
      const hay = `${n.title} ${n.body} ${n.tags.join(" ")} ${n.skillId ? skillLabel(n.skillId) : ""}`.toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });
  const current = selected ? db.notes[selected] : undefined;

  const create = () => {
    const iso = new Date().toISOString();
    const n: NotebookEntry = {
      id: uid("n"),
      title: "Untitled note",
      body: "",
      kind: "note",
      section: group.startsWith("section:") ? (group.slice(8) as SectionId) : null,
      domainId: null,
      skillId: null,
      folder: group.startsWith("folder:") ? group.slice(7) : "",
      tags: [],
      favorite: false,
      linkedQuestionIds: [],
      linkedMistakeIds: [],
      createdAt: iso,
      updatedAt: iso,
    };
    mutate((d) => ({ ...d, notes: { ...d.notes, [n.id]: n } }));
    setSelected(n.id);
    setEditMode(true);
  };

  const patch = (p: Partial<NotebookEntry>) => {
    if (!current) return;
    mutate((d) => ({ ...d, notes: { ...d.notes, [current.id]: { ...d.notes[current.id], ...p, updatedAt: new Date().toISOString() } } }));
  };

  const groups = [
      { id: ALL, label: "All notes", n: notes.length },
      { id: "fav", label: "Favorites", n: notes.filter((x) => x.favorite).length },
      { id: "section:math", label: "Math", n: notes.filter((x) => x.section === "math").length },
      { id: "section:rw", label: "Reading & Writing", n: notes.filter((x) => x.section === "rw").length },
      ...(Object.keys(NOTE_KIND_LABELS) as NoteKind[]).map((k) => ({ id: `kind:${k}`, label: NOTE_KIND_LABELS[k], n: notes.filter((x) => x.kind === k).length })),
      ...folders.map((f) => ({ id: `folder:${f}`, label: `📁 ${f}`, n: notes.filter((x) => x.folder === f).length })),
  ];

  return (
    <Page wide>
      <PageHeader
        title="Notebook"
        description="Your personal SAT reference: formulas, shortcuts, Desmos strategies, and recurring mistakes. Markdown and LaTeX ($x^2$) supported."
        actions={<Button size="sm" onClick={create}><Plus /> New note</Button>}
      />
      <div className="grid gap-4 lg:grid-cols-[200px_300px_1fr]">
        <nav className="flex flex-row flex-wrap gap-1 lg:flex-col" aria-label="Note groups">
          {groups.map((g) => (
            <button key={g.id} onClick={() => setGroup(g.id)} className={cn("flex items-center justify-between rounded-md px-2 py-1.5 text-left text-xs", group === g.id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}>
              <span className="truncate">{g.label}</span>
              <span className="tnum ml-2 text-[11px]">{g.n}</span>
            </button>
          ))}
        </nav>
        <div className="space-y-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes…" className="h-8 text-xs" />
          {filtered.length === 0 ? (
            <Empty icon={NotebookPen} title={notes.length ? "No notes match" : "No notes yet"} description={notes.length ? undefined : "Build your final-revision guide as you study."} />
          ) : (
            <ul className="space-y-1">
              {filtered.map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => { setSelected(n.id); setEditMode(false); }}
                    className={cn("w-full rounded-md border px-3 py-2 text-left", selected === n.id ? "border-brand/50 bg-brand/5" : "border-border hover:bg-muted/30")}
                  >
                    <div className="flex items-center gap-1.5">
                      {n.favorite && <Star className="size-3 fill-warning text-warning" />}
                      <span className="truncate text-sm font-medium">{n.title}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {NOTE_KIND_LABELS[n.kind]}{n.skillId ? ` · ${skillLabel(n.skillId)}` : ""} · {formatDate(n.updatedAt)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0 rounded-lg border border-border bg-card">
          {!current ? (
            <div className="p-6"><Empty title="Select or create a note" /></div>
          ) : (
            <div>
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
                <Input value={current.title} onChange={(e) => patch({ title: e.target.value })} className="h-8 min-w-40 flex-1 border-transparent bg-transparent px-1 text-sm font-medium shadow-none" aria-label="Title" />
                <Button size="icon-sm" variant="ghost" aria-label="Toggle favorite" onClick={() => patch({ favorite: !current.favorite })}>
                  <Star className={cn(current.favorite && "fill-warning text-warning")} />
                </Button>
                <Button size="sm" variant={editMode ? "secondary" : "outline"} onClick={() => setEditMode((v) => !v)}>{editMode ? "Preview" : "Edit"}</Button>
                <Button size="icon-sm" variant="ghost" aria-label="Delete note" onClick={() => setConfirmDel(true)}><Trash2 /></Button>
              </div>
              <div className="flex flex-wrap gap-2 border-b border-border px-4 py-2">
                <Select value={current.kind} onValueChange={(v) => patch({ kind: v as NoteKind })}>
                  <SelectTrigger size="sm" className="h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(NOTE_KIND_LABELS) as NoteKind[]).map((k) => <SelectItem key={k} value={k}>{NOTE_KIND_LABELS[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={current.section ?? NONE} onValueChange={(v) => patch({ section: v === NONE ? null : (v as SectionId), domainId: null, skillId: null })}>
                  <SelectTrigger size="sm" className="h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>No section</SelectItem>
                    <SelectItem value="math">{SECTION_NAMES.math}</SelectItem>
                    <SelectItem value="rw">{SECTION_NAMES.rw}</SelectItem>
                  </SelectContent>
                </Select>
                {current.section && (
                  <Select value={current.skillId ?? NONE} onValueChange={(v) => patch({ skillId: v === NONE ? null : v, domainId: v === NONE ? null : SKILLS.find((s) => s.id === v)?.domainId ?? null })}>
                    <SelectTrigger size="sm" className="h-7 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No skill</SelectItem>
                      {DOMAINS.filter((d) => d.section === current.section).flatMap((d) => d.skills).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                <Input value={current.folder} onChange={(e) => patch({ folder: e.target.value })} placeholder="Folder" className="h-7 w-32 text-xs" />
                <Input
                  defaultValue={current.tags.join(", ")}
                  key={current.id}
                  onBlur={(e) => patch({ tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })}
                  placeholder="tags, comma, separated"
                  className="h-7 w-48 text-xs"
                />
              </div>
              <div className="p-4">
                {editMode ? (
                  <Textarea
                    value={current.body}
                    onChange={(e) => patch({ body: e.target.value })}
                    placeholder={"# Heading\n\nSlope of perpendicular line: $m_2 = -\\frac{1}{m_1}$\n\n- Check the **sign** twice"}
                    className="min-h-96 font-mono text-xs"
                    autoFocus
                  />
                ) : current.body ? (
                  <Markdown source={current.body} />
                ) : (
                  <div className="text-sm text-muted-foreground">Empty note. Click Edit to write.</div>
                )}
                {(current.linkedQuestionIds.length > 0 || current.linkedMistakeIds.length > 0) && (
                  <div className="mt-4 flex flex-wrap gap-1 border-t border-border pt-3">
                    <span className="text-[11px] text-muted-foreground">Linked:</span>
                    {current.linkedQuestionIds.slice(0, 20).map((id) => <Chip key={id}>{id}</Chip>)}
                    {current.linkedMistakeIds.map((id) => <Chip key={id} tone="error">mistake {id.slice(-4)}</Chip>)}
                  </div>
                )}
                <LinkEditor note={current} onChange={patch} />
              </div>
            </div>
          )}
        </div>
      </div>
      <AlertDialog open={confirmDel} onOpenChange={setConfirmDel}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this note?</AlertDialogTitle>
            <AlertDialogDescription>“{current?.title}” will be permanently removed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const id = current!.id;
                mutate((d) => {
                  const notes2 = { ...d.notes };
                  delete notes2[id];
                  return { ...d, notes: notes2 };
                });
                setSelected(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}

function LinkEditor({ note, onChange }: { note: NotebookEntry; onChange: (p: Partial<NotebookEntry>) => void }) {
  const db = useDB()!;
  const [qid, setQid] = useState("");
  const mistakes = Object.values(db.mistakes).filter((m) => m.status !== "resolved" && !note.linkedMistakeIds.includes(m.id));
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
      <Input value={qid} onChange={(e) => setQid(e.target.value)} placeholder="Link question id" className="h-7 w-44 text-xs" />
      <Button
        size="xs"
        variant="outline"
        disabled={!db.questions[qid.trim()]}
        onClick={() => {
          onChange({ linkedQuestionIds: Array.from(new Set([...note.linkedQuestionIds, qid.trim()])) });
          setQid("");
        }}
      >
        Link question
      </Button>
      {mistakes.length > 0 && (
        <Select value="" onValueChange={(v) => onChange({ linkedMistakeIds: [...note.linkedMistakeIds, v], linkedQuestionIds: Array.from(new Set([...note.linkedQuestionIds, db.mistakes[v].questionId])) })}>
          <SelectTrigger size="sm" className="h-7 text-xs"><SelectValue placeholder="Link mistake…" /></SelectTrigger>
          <SelectContent>
            {mistakes.slice(0, 50).map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {skillLabel(db.questions[m.questionId]?.skillId ?? "")} · {m.questionId}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {note.linkedQuestionIds.length > 0 && (
        <Button size="xs" variant="ghost" onClick={() => onChange({ linkedQuestionIds: [], linkedMistakeIds: [] })}>Clear links</Button>
      )}
    </div>
  );
}
