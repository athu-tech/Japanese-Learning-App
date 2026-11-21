"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { EditorialHeading } from "../components/editorial";
import { JapaneseText } from "./japanese-text";

const API_URL = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000"}/api/grammar`;
type GrammarPoint = { id: number; title: string };
type Lesson = { id: string; lessonNumber: number; title: string; points: GrammarPoint[] };
type Question = { id: string; lessonId: string; grammarId: number; prompt: string; questionType: string; choices: string[]; attempts: number; correctAttempts: number; correctStreak: number };
type AnswerResult = { correct: boolean; correctAnswer: string; explanation: string; questionProgress: { attempts: number; correctAttempts: number; correctStreak: number } };
const typeLabels: Record<string, string> = { multiple_choice: "Choose an answer", fill_blank: "Fill in the blank", translation: "Translation", reorder: "Rebuild the sentence", correction: "Correct the sentence", reading: "Short reading" };

export default function WorkbookPage() {
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [mode, setMode] = useState<"mixed" | "lesson" | "point">("mixed");
  const [lessonId, setLessonId] = useState("");
  const [grammarId, setGrammarId] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [isComposing, setIsComposing] = useState(false);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [selectionRestored, setSelectionRestored] = useState(false);
  const sessionKey = `workbook-position-v1:${mode}:${mode === "lesson" ? lessonId : mode === "point" ? grammarId : "mixed"}`;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.has("lessonId")) { setLessonId(params.get("lessonId") ?? ""); setMode("lesson"); }
      else if (params.has("grammarId")) { setGrammarId(params.get("grammarId") ?? ""); setMode("point"); }
      else {
        try {
          const saved = JSON.parse(window.sessionStorage.getItem("workbook-set-v1") ?? "null") as { mode?: unknown; lessonId?: unknown; grammarId?: unknown } | null;
          if (saved?.mode === "mixed" || saved?.mode === "lesson" || saved?.mode === "point") setMode(saved.mode);
          if (typeof saved?.lessonId === "string") setLessonId(saved.lessonId);
          if (typeof saved?.grammarId === "string") setGrammarId(saved.grammarId);
        } catch { /* session storage may be unavailable or contain invalid data */ }
      }
      setSelectionRestored(true);
    }, 0);
    void fetch(`${API_URL}/lessons?level=N5`).then((res) => res.ok ? res.json() : Promise.reject())
      .then((data: Lesson[]) => setLessons(data)).catch(() => setError("Could not load the N5 lesson list."));
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!selectionRestored) return;
    try { window.sessionStorage.setItem("workbook-set-v1", JSON.stringify({ mode, lessonId, grammarId })); } catch { /* session storage may be unavailable */ }
  }, [selectionRestored, mode, lessonId, grammarId]);

  const loadQuestions = useCallback(async () => {
    setLoading(true); setError(""); setResult(null); setAnswer(""); setIsComposing(false); setIndex(0);
    const params = new URLSearchParams({ level: "N5" });
    if (mode === "lesson" && lessonId) params.set("lessonId", lessonId);
    if (mode === "point" && grammarId) params.set("grammarId", grammarId);
    try {
      const response = await fetch(`${API_URL}/practice?${params}`);
      if (!response.ok) throw new Error();
      const data = await response.json() as { questions: Question[] };
      setQuestions(data.questions);
      let savedPosition: string | null = null;
      try { savedPosition = window.sessionStorage.getItem(sessionKey); } catch { /* session storage may be unavailable */ }
      if (savedPosition === "__complete__") setIndex(data.questions.length);
      else {
        const savedIndex = data.questions.findIndex((question) => question.id === savedPosition);
        setIndex(savedIndex >= 0 ? savedIndex : 0);
      }
    } catch { setError("Could not load practice. Check that the backend is running and the workbook migration has been applied."); }
    finally { setLoading(false); }
  }, [mode, lessonId, grammarId, sessionKey]);

  useEffect(() => {
    if (!selectionRestored) return;
    const timer = window.setTimeout(() => {
      if (mode === "mixed" || mode === "lesson" && lessonId || mode === "point" && grammarId) void loadQuestions();
      else { setQuestions([]); setLoading(false); }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadQuestions, mode, lessonId, grammarId, selectionRestored]);
  const current = questions[index];
  const point = lessons.flatMap((lesson) => lesson.points).find((item) => item.id === current?.grammarId);
  const attemptedQuestionCount = questions.filter((question) => question.attempts > 0).length;
  const masteredQuestionCount = questions.filter((question) => question.correctStreak >= 2).length;
  const totalAttempts = questions.reduce((total, question) => total + question.attempts, 0);
  const totalCorrectAttempts = questions.reduce((total, question) => total + question.correctAttempts, 0);

  async function submitAnswer() {
    if (!current || !answer.trim() || sending || isComposing) return;
    setSending(true); setError("");
    try {
      const response = await fetch(`${API_URL}/practice/${current.id}/answer`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer }) });
      if (!response.ok) throw new Error();
      const data = await response.json() as AnswerResult;
      setResult(data);
      setQuestions((items) => items.map((item) => item.id === current.id ? { ...item, attempts: data.questionProgress.attempts, correctAttempts: data.questionProgress.correctAttempts, correctStreak: data.questionProgress.correctStreak } : item));
      try { window.sessionStorage.setItem(sessionKey, questions[index + 1]?.id ?? "__complete__"); } catch { /* session storage may be unavailable */ }
    } catch { setError("Could not save your answer. Please try again."); }
    finally { setSending(false); }
  }

  function nextQuestion() { if (index < questions.length - 1) { setIndex((value) => value + 1); setAnswer(""); setIsComposing(false); setResult(null); } }

  return <main className="page-shell grammar-shell">
    <EditorialHeading eyebrow="Grammar practice" title="Workbook" description="Practise a single pattern, revisit a lesson, or mix grammar across N5. Your answers are saved as you go." />
    <section className="surface-panel workbook-panel">
      <div className="workbook-controls">
        <label>Practice set<select value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}><option value="mixed">Mixed N5</option><option value="lesson">One lesson</option><option value="point">One grammar point</option></select></label>
        {mode === "lesson" && <label>Lesson<select value={lessonId} onChange={(event) => setLessonId(event.target.value)}><option value="">Choose a lesson</option>{lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>Lesson {lesson.lessonNumber}: {lesson.title}</option>)}</select></label>}
        {mode === "point" && <label>Grammar point<select value={grammarId} onChange={(event) => setGrammarId(event.target.value)}><option value="">Choose a point</option>{lessons.flatMap((lesson) => lesson.points.map((item) => <option key={item.id} value={item.id}>L{lesson.lessonNumber} · {item.title}</option>))}</select></label>}
        <button type="button" className="button-secondary" onClick={() => void loadQuestions()} disabled={loading || (mode === "lesson" && !lessonId) || (mode === "point" && !grammarId)}>Refresh set</button>
      </div>
      {!loading && questions.length > 0 && <p className="workbook-saved-progress" role="status">Saved progress in this set: {attemptedQuestionCount} of {questions.length} attempted · {masteredQuestionCount} mastered · {totalCorrectAttempts} correct from {totalAttempts} attempts.</p>}
      {error && <p role="alert" className="workbook-error">{error}</p>}
      {loading ? <p className="loading-state">Loading questions…</p> : questions.length === 0 ? <div className="workbook-empty"><h2>No questions in this set yet</h2><p>Choose another set, or return later when practice has been added. You can study every grammar point whether or not it is marked Learned.</p></div> : !current ? <div className="workbook-empty"><h2>Set complete</h2><p>Your progress is saved. You can start this set again whenever you like.</p><button type="button" className="button-secondary" onClick={() => { try { window.sessionStorage.removeItem(sessionKey); } catch { /* session storage may be unavailable */ } setIndex(0); setAnswer(""); setResult(null); }}>Start again</button></div> : <article className="workbook-question">
        <div className="workbook-question-meta"><span className="eyebrow">{typeLabels[current.questionType] ?? "Practice"}</span><span>{index + 1} / {questions.length}</span></div>
        {point && <p className="workbook-point-name"><Link href="/grammar">{point.title}</Link></p>}
        <h2 className="workbook-prompt"><JapaneseText>{current.prompt}</JapaneseText></h2>
        {current.questionType === "multiple_choice" ? <div className="practice-choices" role="group" aria-label="Answer choices">{current.choices.map((choice) => <button type="button" key={choice} className={`practice-choice${answer === choice ? " is-selected" : ""}${result && choice === answer ? result.correct ? " is-correct" : " is-incorrect" : ""}`} disabled={!!result || sending} onClick={() => setAnswer(choice)}><JapaneseText>{choice}</JapaneseText></button>)}</div> : <label className="workbook-answer-label">Your answer<textarea lang="ja" autoCapitalize="off" spellCheck={false} value={answer} rows={2} disabled={!!result || sending} onChange={(event) => setAnswer(event.target.value)} onCompositionStart={() => setIsComposing(true)} onCompositionEnd={(event) => { setAnswer(event.currentTarget.value); setIsComposing(false); }} placeholder={current.questionType === "reorder" ? "Type the sentence in the right order" : "Write your answer"} /></label>}
        {current.questionType !== "multiple_choice" && <details className="workbook-input-hint"><summary>Need to type Japanese?</summary><p>Enable a Japanese keyboard or IME in your device settings. On Windows, add Japanese under Settings → Time &amp; language → Language &amp; region, then switch input with <kbd>Win</kbd>+<kbd>Space</kbd>. With Microsoft IME, type in romaji, press <kbd>Space</kbd> to see kanji candidates, and <kbd>Enter</kbd> to confirm.</p></details>}
        {result && <div className={`practice-feedback ${result.correct ? "is-correct" : "is-incorrect"}`} role="status"><strong>{result.correct ? "Correct" : "Not quite."}</strong><p><span>Answer:</span> <span lang="ja"><JapaneseText>{result.correctAnswer}</JapaneseText></span></p><p><JapaneseText>{result.explanation}</JapaneseText></p></div>}
        <div className="workbook-actions"><span>{current.attempts > 0 ? `Answered ${current.attempts} times · ${current.correctAttempts} correct · streak ${current.correctStreak}/2` : "Progress saves when you submit an answer."}</span>{!result ? <button type="button" className="button-primary" disabled={!answer.trim() || sending || isComposing} onClick={() => void submitAnswer()}>{sending ? "Checking…" : "Check answer"}</button> : <button type="button" className="button-primary" disabled={index === questions.length - 1} onClick={nextQuestion}>{index === questions.length - 1 ? "Set complete" : "Next question →"}</button>}</div>
      </article>}
    </section>
    <p className="workbook-backlink"><Link href="/grammar">← Return to Grammar lessons</Link></p>
  </main>;
}
