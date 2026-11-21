"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { EditorialHeading } from "../components/editorial";

const API_URL = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000"}/api/grammar`;
const STATUSES = ["Not started", "In progress", "Learned"] as const;
type GrammarStatus = (typeof STATUSES)[number];
type GrammarExample = { ja: string; furigana?: string; en: string };
type GrammarPoint = {
  id: number;
  title: string;
  explanation: string;
  formationPattern: string | null;
  example: string;
  exampleReading: string | null;
  meaning: string;
  romaji?: string | null;
  examples?: GrammarExample[];
  tags?: string[];
  notes?: string | null;
  sourceKey?: string | null;
  externalId?: string | null;
  status: GrammarStatus;
  questionCount?: number;
  masteredQuestionCount?: number;
};
type LessonSummary = {
  id: string;
  level: string;
  lessonNumber: number;
  title: string;
  description: string;
  questionCount: number;
  masteredQuestionCount: number;
  isComplete: boolean;
  points: GrammarPoint[];
};
type LessonDetail = LessonSummary & { points: GrammarPoint[] };

function FuriganaText({ source }: { source: string }): ReactNode {
  const parts: ReactNode[] = [];
  const markup = /\{([^|{}]+)\|([^{}]+)\}/g;
  let cursor = 0;
  let index = 0;
  for (const match of source.matchAll(markup)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push(source.slice(cursor, start));
    parts.push(<ruby key={`ruby-${index}`}>{match[1]}<rt>{match[2]}</rt></ruby>);
    cursor = start + match[0].length;
    index += 1;
  }
  if (cursor < source.length) parts.push(source.slice(cursor));
  return <>{parts}</>;
}

export default function GrammarPage() {
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [level, setLevel] = useState<"N5" | "N4" | "N3">("N5");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<LessonDetail | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [pointIndex, setPointIndex] = useState(0);

  const loadLessons = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/lessons?level=${level}`);
      if (!response.ok) throw new Error("Could not load lessons.");
      setLessons((await response.json()) as LessonSummary[]);
    } catch {
      setError("Could not load grammar lessons. Check that the backend is running and migrations are applied.");
    } finally {
      setLoading(false);
    }
  }, [level]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadLessons(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLessons]);

  async function openLesson(id: string) {
    setError("");
    try {
      const response = await fetch(`${API_URL}/lessons/${id}`);
      if (!response.ok) throw new Error();
      setDetail((await response.json()) as LessonDetail);
      setPointIndex(0);
    } catch {
      setError("Could not open this lesson. Please try again.");
    }
  }

  async function updateStatus(id: number, status: GrammarStatus) {
    const oldPoint = detail?.points.find((point) => point.id === id);
    if (!oldPoint || oldPoint.status === status) return;
    setSavingId(id);
    setError("");
    try {
      const response = await fetch(`${API_URL}/${id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!response.ok) throw new Error();
      setDetail((current) => current ? { ...current, points: current.points.map((point) => point.id === id ? { ...point, status } : point) } : current);
      await loadLessons();
    } catch {
      setError("Could not save your grammar status. Please try again.");
    } finally {
      setSavingId(null);
    }
  }

  const selectedPoint = detail?.points[pointIndex];
  const completedCount = lessons.filter((lesson) => lesson.isComplete).length;

  return (
    <main className="page-shell grammar-shell">
      <EditorialHeading eyebrow="Grammar curriculum" title="Grammar" description="Learn connected patterns in short lessons, then check your understanding with practice." />

      {detail ? (
        <section className="surface-panel lesson-detail-panel" aria-label={`${detail.title} lesson`}>
          <div className="lesson-detail-heading">
            <div className="lesson-breadcrumb"><button type="button" className="text-link" onClick={() => setDetail(null)}>← All lessons</button><span aria-hidden="true">/</span><span>{level} · Lesson {detail.lessonNumber}</span></div>
            <span className="eyebrow">{level} · Lesson {detail.lessonNumber}</span>
            <h2>{detail.title}</h2>
            <p>{detail.description}</p>
            <div className="lesson-progress-line" aria-label={`${detail.masteredQuestionCount} of ${detail.questionCount} exercises mastered`}>
              <span style={{ width: `${detail.questionCount ? (detail.masteredQuestionCount / detail.questionCount) * 100 : 0}%` }} />
            </div>
            <small>{detail.masteredQuestionCount} / {detail.questionCount} practice questions mastered · each needs two consecutive correct answers</small>
          </div>

          <div className="grammar-study-layout">
            <nav className="grammar-point-nav" aria-label="Grammar points in this lesson">
              <span className="eyebrow">Lesson points · {detail.points.length}</span>
              {detail.points.map((point, index) => (
                <button type="button" key={point.id} aria-current={index === pointIndex ? "step" : undefined} onClick={() => setPointIndex(index)}>
                  <span className="grammar-point-nav-index">{String(index + 1).padStart(2, "0")}</span><span lang="ja">{point.title}</span><small>{point.status}</small>
                </button>
              ))}
              <Link className="button-primary workbook-link" href={`/workbook?lessonId=${encodeURIComponent(detail.id)}`}>Practice this lesson →</Link>
            </nav>
            <div className="grammar-point-stack">
            {selectedPoint && (() => { const point = selectedPoint; return (
              <article className="grammar-point-card" key={point.id}>
                <div className="grammar-point-title-row">
                  <div><span className="eyebrow">Grammar point</span><h3 lang="ja">{point.title}</h3>{point.romaji && <small>{point.romaji}</small>}</div>
                  <label className="grammar-status-control">Progress
                    <select value={point.status} disabled={savingId === point.id} onChange={(event) => void updateStatus(point.id, event.target.value as GrammarStatus)}>
                      {STATUSES.map((status) => <option key={status}>{status}</option>)}
                    </select>
                  </label>
                </div>
                <p>{point.explanation}</p>
                {point.formationPattern && <p className="formation-pattern"><strong>Formation</strong><br />{point.formationPattern}</p>}
                {(point.examples?.length ? point.examples : [{ ja: point.example, furigana: point.exampleReading ?? undefined, en: point.meaning }]).map((example, index) => (
                  <div className="japanese-example" lang="ja" key={`${point.id}-example-${index}`}>
                    <p><FuriganaText source={example.furigana ?? example.ja} /></p>
                    {example.furigana && <small className="sr-only">Reading shown above.</small>}
                    <span lang="en">{example.en}</span>
                  </div>
                ))}
                {point.notes && <p className="grammar-source-note"><strong>Usage note</strong> {point.notes}</p>}
                {!!point.tags?.length && <div className="grammar-tags" aria-label="Grammar tags">{point.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
                <div className="grammar-point-navigation"><button type="button" className="button-secondary" disabled={pointIndex === 0} onClick={() => setPointIndex((index) => Math.max(0, index - 1))}>← Previous point</button><Link href={`/workbook?grammarId=${point.id}`}>Practise this point →</Link><span>{pointIndex + 1} / {detail.points.length}</span><button type="button" className="button-secondary" disabled={pointIndex >= detail.points.length - 1} onClick={() => setPointIndex((index) => Math.min(detail.points.length - 1, index + 1))}>Next point →</button></div>
              </article>
            ); })()}
          </div>
          </div>

        </section>
      ) : (
        <>
          <div className="library-controls">
            <label htmlFor="grammar-level" className="font-medium">JLPT Level</label>
            <select id="grammar-level" value={level} onChange={(event) => setLevel(event.target.value as "N5" | "N4" | "N3")} className="rounded-lg border bg-background px-3 py-2">
              <option value="N5">N5 — Beginner</option><option value="N4">N4 — Elementary</option><option value="N3">N3 — Intermediate</option>
            </select>
          </div>
          {error && <p role="alert" className="mb-5 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          {!loading && lessons.length > 0 && <section className="library-progress surface-panel">
            <div className="flex justify-between gap-3 text-sm"><span>Lesson progress</span><span>{completedCount} / {lessons.length} lessons mastered</span></div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-200"><div className="h-full rounded-full bg-emerald-700 transition-all" style={{ width: `${(completedCount / lessons.length) * 100}%` }} /></div>
            <p className="mt-2 text-sm text-gray-600">OpenJLPT’s N5-level set is a community approximation, not an official JLPT grammar checklist.</p>
          </section>}
          {loading ? <p className="loading-state">Loading grammar lessons…</p> : lessons.length === 0 && !error ? <div className="rounded-xl border border-dashed p-8 text-center text-gray-600"><p className="font-medium">No {level} grammar lessons yet.</p><p className="mt-1 text-sm">The {level} curriculum is empty for now. Lessons will appear when content is added.</p></div> : error ? null : <section className="lesson-list" aria-label={`${level} grammar lessons`}>
            {lessons.map((lesson) => <article className="lesson-card curriculum-lesson-card" key={lesson.id}>
              <div className="curriculum-lesson-heading"><div><span className="eyebrow">Lesson {lesson.lessonNumber} · {level}</span><h2>{lesson.title}</h2><p>{lesson.description}</p></div><span className={`lesson-completion-badge${lesson.isComplete ? " is-complete" : ""}`}>{lesson.isComplete ? "Mastered" : `${lesson.masteredQuestionCount}/${lesson.questionCount} mastered`}</span></div>
              <div className="curriculum-point-preview">{lesson.points.map((point) => <div key={point.id}><span lang="ja">{point.title}</span><small>{point.status}</small></div>)}</div>
              <button type="button" className="button-primary" onClick={() => void openLesson(lesson.id)}>Open lesson →</button>
            </article>)}
          </section>}
        </>
      )}
      <aside className="grammar-attribution" aria-label="Grammar data attribution">
        Grammar content from <a href="https://github.com/evanclan/OpenJLPT" target="_blank" rel="noreferrer">OpenJLPT contributors</a>, licensed under <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>. See the project’s <a href="https://github.com/evanclan/OpenJLPT/blob/0d1d3410bec90bd4098a7c72de820543cb4f707c/NOTICE.md" target="_blank" rel="noreferrer">source notice and upstream attribution</a>. JLPT levels are unofficial community approximations.
      </aside>
    </main>
  );
}
