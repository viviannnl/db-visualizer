import type { Lesson, ModuleId } from "./types";
import { indexLessons } from "./lessons/indexes";
import { transactionLessons } from "./lessons/transactions";
import { recoveryLessons } from "./lessons/recovery";
import { queryLessons } from "./lessons/queries";
import { replicationLessons } from "./lessons/replication";

export interface Module {
  id: ModuleId;
  no: string;
  name: string;
  /** the question the whole module answers */
  blurb: string;
  lessons: Lesson[];
  /** lessons planned but not built yet, shown as unlit keys */
  planned: string[];
}

export const modules: Module[] = [
  { id: "indexes", no: "01", name: "Indexes", blurb: "Finding rows without reading them all", lessons: indexLessons, planned: [] },
  { id: "queries", no: "02", name: "Queries", blurb: "What a SELECT really does", lessons: queryLessons, planned: [] },
  { id: "transactions", no: "03", name: "Transactions", blurb: "Many users at once", lessons: transactionLessons, planned: [] },
  { id: "recovery", no: "04", name: "Recovery", blurb: "Surviving a crash", lessons: recoveryLessons, planned: [] },
  { id: "replication", no: "05", name: "Replication", blurb: "More than one machine", lessons: replicationLessons, planned: [] },
];

export const lessons: Lesson[] = modules.flatMap((m) => m.lessons);
export const lessonBySlug = (slug: string) => lessons.find((l) => l.slug === slug);
export const moduleOf = (lesson: Lesson) => modules.find((m) => m.id === lesson.module)!;

/** Where a lesson sits: its module, its number within it, and its neighbours across the course. */
export function locate(slug: string) {
  const i = lessons.findIndex((l) => l.slug === slug);
  if (i === -1) return null;
  const mod = moduleOf(lessons[i]);
  const n = mod.lessons.indexOf(lessons[i]) + 1;
  return { lesson: lessons[i], module: mod, no: n, channel: `${mod.no}.${n}`, prev: lessons[i - 1] ?? null, next: lessons[i + 1] ?? null };
}
