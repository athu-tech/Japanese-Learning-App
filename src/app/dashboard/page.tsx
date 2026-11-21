"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { EditorialHeading } from "../components/editorial";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";
const DAILY_LIMIT_KEY = "dailyStudyLimits";
function readLimits() { try { const value = JSON.parse(localStorage.getItem(DAILY_LIMIT_KEY) ?? "{}"); return { vocabulary: Number.isInteger(value.vocabulary) ? Math.max(0,Math.min(50,value.vocabulary)) : 10, kanji: Number.isInteger(value.kanji) ? Math.max(0,Math.min(50,value.kanji)) : 5 }; } catch { return { vocabulary: 10, kanji: 5 }; } }
function getDailyWordLimit() { return readLimits().vocabulary; }
function getDailyKanjiLimit() { return readLimits().kanji; }
const CATEGORIES = ["vocabulary", "kanji", "grammar"] as const;
type Category = (typeof CATEGORIES)[number];
type Level = "N5" | "N4" | "N3";

type VocabularyEntry = {
  id: number;
  word: string;
  reading: string;
  meaning: string;
};
type GrammarPoint = { id: number; title: string; status: string };
type KanjiEntry = { id: number; character: string; status: string };
type ReviewRecord = { vocabularyId: number };
type KanjiReviewRecord = { kanjiId: number };
type AssessmentResult = {
  score: number;
  total: number;
  categoryScores: Partial<Record<Category, number>>;
  incorrectQuestionIds: string[];
};
type DailyProgress = {
  studyDate: string;
  dailyNewWordLimit: number;
  newWordsStudiedToday: number;
  newWordsRemaining: number;
};
type StudySession = {
  dueCards: { id: number }[];
  newCards: { id: number }[];
  dailyProgress: DailyProgress;
};
type DashboardData = {
  vocabulary: VocabularyEntry[];
  reviews: ReviewRecord[];
  grammar: GrammarPoint[];
  kanji: KanjiEntry[];
  kanjiReviews: KanjiReviewRecord[];
  studySession: StudySession;
  kanjiStudySession: { dueCards: {id:number}[]; newCards:{id:number}[]; dailyProgress:{dailyNewKanjiLimit:number;newKanjiStudiedToday:number;newKanjiRemaining:number} };
};

const categoryDetails: Record<
  Category,
  { label: string; href: string; maximum: number }
> = {
  vocabulary: { label: "Vocabulary", href: "/vocabulary", maximum: 10 },
  kanji: { label: "Kanji", href: "/kanji", maximum: 5 },
  grammar: { label: "Grammar", href: "/grammar", maximum: 5 },
};

function readAssessmentResult(): AssessmentResult | null {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem("assessmentResult") ?? "null",
    );
    if (!value || typeof value !== "object") return null;

    const result = value as Record<string, unknown>;
    if (
      typeof result.score !== "number" ||
      !Number.isFinite(result.score) ||
      typeof result.total !== "number" ||
      !Number.isFinite(result.total) ||
      result.total <= 0 ||
      result.score < 0 ||
      result.score > result.total
    ) {
      return null;
    }

    const rawScores = result.categoryScores;
    const categoryScores: Partial<Record<Category, number>> = {};
    if (rawScores && typeof rawScores === "object") {
      for (const category of CATEGORIES) {
        const score = (rawScores as Record<string, unknown>)[category];
        if (
          typeof score === "number" &&
          Number.isFinite(score) &&
          score >= 0 &&
          score <= categoryDetails[category].maximum
        ) {
          categoryScores[category] = score;
        }
      }
    }

    return {
      score: result.score,
      total: result.total,
      categoryScores,
      incorrectQuestionIds: Array.isArray(result.incorrectQuestionIds)
        ? [...new Set(result.incorrectQuestionIds.filter(
            (id): id is string => typeof id === "string",
          ))]
        : [],
    };
  } catch {
    return null;
  }
}

function ProgressBar({ value, maximum }: { value: number; maximum: number }) {
  const percentage = maximum > 0 ? Math.min(100, (value / maximum) * 100) : 0;
  return (
    <div
      className="mt-3 h-2 overflow-hidden rounded-full bg-gray-200"
      role="progressbar"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={maximum}
    >
      <div
        className="h-full rounded-full bg-emerald-700 transition-all"
        style={{ width: `${percentage}%` }}
      />
    </div>
  );
}

export default function Dashboard() {
  const [level, setLevel] = useState<Level>("N5");
  const [data, setData] = useState<DashboardData | null>(null);
  const [assessment, setAssessment] = useState<AssessmentResult | null>(null);
  const [loadedLevel, setLoadedLevel] = useState<Level | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function loadDashboard() {
      try {
        const endpoints = [
          `/api/vocabulary?level=${level}`,
          "/api/reviews",
          `/api/grammar?level=${level}`,
          `/api/kanji?level=${level}`,
          "/api/kanji/reviews",
          `/api/vocabulary/study?level=${level}&limit=${getDailyWordLimit()}`,
          `/api/kanji/study?level=${level}&limit=${getDailyKanjiLimit()}`,
        ];
        const responses = await Promise.all(
          endpoints.map((endpoint) =>
            fetch(`${API_URL}${endpoint}`, { signal: controller.signal }),
          ),
        );
        if (responses.some((response) => !response.ok)) {
          throw new Error("Failed to load dashboard data");
        }

        const [vocabulary, reviews, grammar, kanji, kanjiReviews, studySession, kanjiStudySession] =
          await Promise.all(responses.map((response) => response.json()));
        if (controller.signal.aborted) return;
        setData({ vocabulary, reviews, grammar, kanji, kanjiReviews, studySession, kanjiStudySession });
        setError("");
      } catch (loadError) {
        if (loadError instanceof Error && loadError.name === "AbortError") return;
        setData(null);
        setError("Couldn’t load your learning progress. Check that the backend is running.");
      } finally {
        if (!controller.signal.aborted) setLoadedLevel(level);
      }
    }

    void loadDashboard();
    return () => controller.abort();
  }, [level]);

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setAssessment(readAssessmentResult()),
      0,
    );
    return () => window.clearTimeout(timeout);
  }, []);

  const reviewedVocabularyCount = useMemo(() => {
    if (!data) return 0;
    const vocabularyIds = new Set(data.vocabulary.map((item) => item.id));
    return new Set(
      data.reviews
        .filter((review) => vocabularyIds.has(review.vocabularyId))
        .map((review) => review.vocabularyId),
    ).size;
  }, [data]);

  const learnedGrammarCount =
    data?.grammar.filter((item) => item.status === "Learned").length ?? 0;
  const kanjiIds = new Set(data?.kanji.map((item) => item.id) ?? []);
  const reviewedKanjiCount = new Set(data?.kanjiReviews.filter((review) => kanjiIds.has(review.kanjiId)).map((review) => review.kanjiId) ?? []).size;
  const dueReviewCount = data?.studySession.dueCards.length ?? 0;
  const dueKanjiCount = data?.kanjiStudySession.dueCards.length ?? 0;
  const dailyProgress = data?.studySession.dailyProgress;
  const missedQuestionCount = assessment?.incorrectQuestionIds.length ?? 0;
  const todayHref = dueReviewCount > 0 ? "/vocabulary" : dueKanjiCount > 0 ? "/kanji" : dailyProgress?.newWordsRemaining ? "/vocabulary" : "/kanji";
  const todayAction = dueReviewCount > 0 ? "Review vocabulary" : dueKanjiCount > 0 ? "Review kanji" : dailyProgress?.newWordsRemaining ? "Study vocabulary" : "Study kanji";

  const assessmentCategories = CATEGORIES.map((category) => {
    const score = assessment?.categoryScores[category];
    const maximum = categoryDetails[category].maximum;
    return {
      category,
      score,
      maximum,
      percentage:
        score === undefined ? null : Math.min(100, (score / maximum) * 100),
    };
  });
  const categoriesNeedingPractice = assessmentCategories.filter(
    (category) => category.percentage !== null && category.percentage < 70,
  ).sort((a, b) => (a.percentage ?? 0) - (b.percentage ?? 0));
  const weakestCategory = categoriesNeedingPractice[0];

  if (loadedLevel !== level) return <main className="page-shell"><p className="loading-state">Loading your progress...</p></main>;

  return (
    <main className="page-shell">
      <EditorialHeading eyebrow="Study overview" title="おかえり、" description="A little practice today builds a lasting foundation.">
        <label className="field-label">Learning level<select className="mt-2 block" value={level} onChange={(event) => setLevel(event.target.value as Level)}><option value="N5">N5 · Beginner</option><option value="N4">N4 · Elementary</option><option value="N3">N3 · Intermediate</option></select></label>
      </EditorialHeading>
      {error && <p role="alert" className="alert-error">{error}</p>}

      <section className="dashboard-today surface-panel">
        <div className="section-heading"><div><p className="eyebrow">A steady session</p><h2>Today&apos;s study</h2><p className="section-note">Reviews are ready regardless of your new-item limits.</p></div><Link href={todayHref} className="button-primary">{todayAction} <span aria-hidden="true">→</span></Link></div>
        {data && dailyProgress ? <div className="today-summary-grid">
          <Link href="/vocabulary" className="today-metric"><span className="metric-kicker">Reviews due</span><strong>{dueReviewCount + dueKanjiCount}</strong><span className="metric-detail">{dueReviewCount} vocabulary · {dueKanjiCount} kanji</span></Link>
          <Link href="/vocabulary" className="today-metric"><span className="metric-kicker">New vocabulary</span><strong>{dailyProgress.newWordsRemaining}<small> / {dailyProgress.dailyNewWordLimit}</small></strong><span className="metric-detail">remaining today</span></Link>
          <Link href="/kanji" className="today-metric"><span className="metric-kicker">New kanji</span><strong>{data.kanjiStudySession.dailyProgress.newKanjiRemaining}<small> / {data.kanjiStudySession.dailyProgress.dailyNewKanjiLimit}</small></strong><span className="metric-detail">remaining today</span></Link>
        </div> : <p className="empty-note">Today&apos;s study totals are unavailable until the backend reconnects.</p>}
      </section>

      <section className="surface-panel">
        <div className="section-heading"><div><p className="eyebrow">Long-term learning</p><h2>Your progress · {level}</h2><p className="section-note">Reviewed vocabulary and kanji count distinct cards scheduled. Grammar reflects items you marked learned.</p></div></div>
        {error ? <p className="empty-note">Progress totals are unavailable until the backend reconnects.</p> : !data || !(data.vocabulary.length + data.grammar.length + data.kanji.length) ? <p className="empty-note">No learning items are available for {level} yet. Your progress will appear here when content is added.</p> : <div className="progress-grid">
          <ProgressCard title="Vocabulary reviewed" completed={reviewedVocabularyCount} total={data.vocabulary.length} href="/vocabulary" detail="Distinct vocabulary cards with saved review history" />
          <ProgressCard title="Grammar marked learned" completed={learnedGrammarCount} total={data.grammar.length} href="/grammar" detail={`${data.grammar.length - learnedGrammarCount} not yet marked learned`} />
          <ProgressCard title="Kanji studied" completed={reviewedKanjiCount} total={data.kanji.length} href="/kanji" detail="Distinct characters with saved FSRS review history" />
        </div>}
      </section>

      <section className="surface-panel assessment-panel">
        <div className="section-heading"><div><p className="eyebrow">N5 knowledge check</p><h2>Assessment &amp; focus</h2><p className="section-note">A short snapshot to guide your next study session, not a measure of full JLPT mastery.</p></div><Link href="/assessment" className="button-secondary">{assessment ? "Retake check" : "Take assessment"}</Link></div>
        {!assessment ? <p className="empty-note">No assessment result yet. Take the short check to identify useful areas to revisit.</p> : <div className="assessment-overview">
          <div className="assessment-score"><strong>{assessment.score}<small> / {assessment.total}</small></strong><span>{Math.round((assessment.score / assessment.total) * 100)}% overall</span><span className="metric-detail">Assessment score · not mastery</span></div>
          <div className="assessment-categories">{assessmentCategories.map(({ category, score, maximum, percentage }) => <Link href={categoryDetails[category].href} key={category} className="assessment-category"><span>{categoryDetails[category].label}</span><strong>{score === undefined ? "—" : `${score} / ${maximum}`}</strong>{percentage !== null && <ProgressBar value={score ?? 0} maximum={maximum} />}</Link>)}</div>
          <div className="assessment-focus">{weakestCategory ? <><p className="metric-kicker">NEXT FOCUS</p><h3>{categoryDetails[weakestCategory.category].label}</h3><p>{categoriesNeedingPractice.map((item) => `${categoryDetails[item.category].label} ${item.score}/${item.maximum}`).join(" · ")} fell below 70%.</p><Link href={categoryDetails[weakestCategory.category].href} className="text-link">Practice {categoryDetails[weakestCategory.category].label.toLowerCase()} →</Link></> : <><p className="metric-kicker">NEXT FOCUS</p><h3>{assessmentCategories.some((item) => item.percentage !== null) ? "Balanced practice" : "Retake assessment"}</h3><p>{assessmentCategories.some((item) => item.percentage !== null) ? "No category fell below 70%. Keep regular practice across all three areas." : "Category scores are unavailable in this saved result."}</p></>}
            {missedQuestionCount > 0 && <p className="missed-summary">{missedQuestionCount} missed {missedQuestionCount === 1 ? "question" : "questions"} will be marked in your roadmap.</p>}
          </div>
        </div>}
      </section>
    </main>
  );
}

function ProgressCard({
  title,
  completed,
  total,
  href,
  detail,
}: {
  title: string;
  completed: number;
  total: number;
  href: string;
  detail: string;
}) {
  return (
    <Link href={href} className="progress-card">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-semibold">{title}</h3>
        <span className="text-sm text-gray-600">{completed} / {total}</span>
      </div>
      <ProgressBar value={completed} maximum={total} />
      <p className="mt-2 text-sm text-gray-500">{detail}</p>
    </Link>
  );
}
