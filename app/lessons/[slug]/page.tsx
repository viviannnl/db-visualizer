import { notFound } from "next/navigation";
import { Console } from "@/components/Console";
import { lessonBySlug, lessons } from "@/lib/course";

export function generateStaticParams() {
  return lessons.map((l) => ({ slug: l.slug }));
}

export default async function LessonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!lessonBySlug(slug)) notFound();
  return <Console key={slug} slug={slug} />;
}
