"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  CalendarCheck,
  ChevronsLeft,
  ClipboardCheck,
  ChevronsRight,
  FileWarning,
  GitBranch,
  History,
  LayoutDashboard,
  Library,
  Menu,
  NotebookPen,
  Settings,
  Upload,
  X,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { mutate, useDB } from "@/lib/store";
import { daysUntil, formatDate } from "@/lib/ids";
import { mistakeCounts, vocabCounts } from "@/lib/analytics";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const NAV = [
  {
    label: "Overview",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/planner", label: "Study Plan", icon: CalendarCheck },
    ],
  },
  {
    label: "Study",
    items: [
      { href: "/practice", label: "Practice Library", icon: Library },
      { href: "/tests", label: "Practice Tests", icon: ClipboardCheck },
      { href: "/skills", label: "Skill Tree", icon: GitBranch },
      { href: "/mistakes", label: "Mistake Journal", icon: FileWarning, badge: "mistakes" as const },
      { href: "/vocabulary", label: "Vocabulary", icon: BookOpen, badge: "vocab" as const },
      { href: "/notebook", label: "Notebook", icon: NotebookPen },
    ],
  },
  {
    label: "Performance",
    items: [
      { href: "/analytics", label: "Analytics", icon: BarChart3 },
      { href: "/exams", label: "Exam History", icon: History },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/import", label: "Import", icon: Upload },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

function Logo({ collapsed }: { collapsed: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2 px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md">
      <svg viewBox="0 0 24 24" className="size-6 shrink-0" aria-hidden>
        <rect width="24" height="24" rx="6" className="fill-brand" />
        <path d="M6 17 L12 7 L18 17" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9.2 13.5 H14.8" stroke="white" strokeWidth="2" strokeLinecap="round" />
      </svg>
      {!collapsed && (
        <span className="text-[15px] font-semibold tracking-tight">
          Ascend
        </span>
      )}
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const db = useDB()!;
  const pathname = usePathname();
  const collapsed = db.settings.sidebarCollapsed;
  const [mobileOpen, setMobileOpen] = useState(false);
  const mc = mistakeCounts(db);
  const vc = vocabCounts(db);
  const days = daysUntil(db.settings.examDate);
  const badges = { mistakes: mc.due, vocab: vc.due };

  const toggle = () => mutate((d) => ({ ...d, settings: { ...d.settings, sidebarCollapsed: !d.settings.sidebarCollapsed } }));

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/"));

  const nav = (isCollapsed: boolean) => (
    <nav className="flex flex-1 flex-col gap-4 overflow-y-auto px-2 py-3" aria-label="Main">
      {NAV.map((g) => (
        <div key={g.label}>
          {!isCollapsed && <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">{g.label}</div>}
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => {
              const Icon = it.icon;
              const active = isActive(it.href);
              const badge = "badge" in it && it.badge ? badges[it.badge] : 0;
              const link = (
                <Link
                  href={it.href}
                  onClick={() => setMobileOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "bg-sidebar-accent text-foreground" : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                    isCollapsed && "justify-center px-0",
                  )}
                >
                  <Icon className={cn("size-4 shrink-0", active && "text-brand")} />
                  {!isCollapsed && <span className="flex-1 truncate">{it.label}</span>}
                  {!isCollapsed && badge > 0 && (
                    <span className="tnum rounded bg-brand/15 px-1.5 text-[11px] font-medium text-brand">{badge}</span>
                  )}
                </Link>
              );
              return (
                <li key={it.href}>
                  {isCollapsed ? (
                    <Tooltip>
                      <TooltipTrigger asChild>{link}</TooltipTrigger>
                      <TooltipContent side="right">
                        {it.label}
                        {badge > 0 ? ` · ${badge} due` : ""}
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen w-full">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex transition-[width] duration-150",
          collapsed ? "w-14" : "w-56",
        )}
      >
        <div className={cn("flex h-12 items-center border-b border-sidebar-border px-3", collapsed ? "justify-center" : "justify-between")}>
          <Logo collapsed={collapsed} />
        </div>
        {nav(collapsed)}
        <div className="border-t border-sidebar-border p-2">
          {!collapsed && (
            <div className="mb-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground">
              <span className="tnum font-medium text-foreground">{days >= 0 ? days : 0}</span> days to SAT · {formatDate(db.settings.examDate).replace(/, \d{4}$/, "")}
            </div>
          )}
          <button
            onClick={toggle}
            className="flex h-8 w-full items-center justify-center gap-2 rounded-md text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronsRight className="size-4" /> : <><ChevronsLeft className="size-4" /> Collapse</>}
          </button>
        </div>
      </aside>

      {/* Mobile header + drawer */}
      <div className="fixed inset-x-0 top-0 z-30 flex h-12 items-center justify-between border-b border-border bg-background/90 px-3 backdrop-blur md:hidden">
        <Logo collapsed={false} />
        <button onClick={() => setMobileOpen(true)} aria-label="Open menu" className="rounded-md p-2 hover:bg-muted">
          <Menu className="size-5" />
        </button>
      </div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal>
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-sidebar-border bg-sidebar">
            <div className="flex h-12 items-center justify-between border-b border-sidebar-border px-3">
              <Logo collapsed={false} />
              <button onClick={() => setMobileOpen(false)} aria-label="Close menu" className="rounded-md p-2 hover:bg-muted">
                <X className="size-4" />
              </button>
            </div>
            {nav(false)}
          </aside>
        </div>
      )}

      <main className="min-w-0 flex-1 pt-12 md:pt-0">{children}</main>
    </div>
  );
}
