import { test, expect } from './lib/fixtures';
import { EP } from './lib/endpoints';
import { Hierarchy, QuizArtifact } from './lib/schemas';
import { expectOk, loadMeta, sphereHeaders, SESSION_FILE } from './lib/sphereStagingClient';
import td from './data/api-data.json';

/**
 * Quiz JSON is served from a PUBLIC endpoint, so the main risk is answer leakage.
 * HAR finding (Nov 2026): graded assessments (passPercentage 75) ship isCorrect=false everywhere ✔,
 * the practice "Knowledge Assessment" (passPercentage 0) ships real answers – acceptable for practice.
 * Finding the quiz files needs the course hierarchy, which DOES need a login.
 */
test.describe('Assessment artifacts', () => {
  let quizzes: { id: string; name: string; url: string }[] = [];

  test.beforeAll(async ({ playwright, baseURL }) => {
    const ctx = await playwright.request.newContext({ baseURL, storageState: SESSION_FILE });
    const res = await ctx.get(EP.hierarchy(td.course.courseId), {
      headers: sphereHeaders(baseURL!, loadMeta().userId),
      maxRedirects: 0,
    });
    const raw = await res.text();
    if (res.status() !== 200 || !raw.trimStart().startsWith('{')) {
      throw new Error(`Course hierarchy needs a valid session — got ${res.status()}: ${raw.slice(0, 150)}`);
    }
    const course = Hierarchy.parse(JSON.parse(raw)).result.content;
    const walk = (n: any): any[] => [n, ...(n.children ?? []).flatMap(walk)];
    quizzes = walk(course)
      .filter((n) => n.mimeType === 'application/json' && n.artifactUrl?.endsWith('quiz.json'))
      .map((n) => ({ id: n.identifier, name: n.name, url: EP.quizFromArtifactUrl(n.artifactUrl) }));
    await ctx.dispose();
  });

  test('course exposes at least one quiz', async () => {
    expect(quizzes.length).toBeGreaterThan(0);
  });

  test('every quiz JSON is well-formed', async ({ anonApi }) => {
    for (const q of quizzes) {
      const r = await anonApi.get(q.url);
      const quiz = expectOk(r, QuizArtifact);

      expect.soft(quiz.randomCount ?? quiz.questions.length, `${q.name}: randomCount > questions`).toBeLessThanOrEqual(
        quiz.questions.length,
      );
      const ids = quiz.questions.map((x) => x.questionId);
      expect.soft(new Set(ids).size, `${q.name}: duplicate questionIds`).toBe(ids.length);

      for (const qq of quiz.questions) {
        const optIds = qq.options.map((o) => o.optionId);
        expect.soft(new Set(optIds).size, `${q.name}/${qq.questionId}: duplicate optionIds`).toBe(optIds.length);
      }
    }
  });

  test('graded assessments do NOT leak correct answers', async ({ anonApi }) => {
    for (const q of quizzes) {
      const quiz = expectOk(await anonApi.get(q.url), QuizArtifact);
      if (quiz.passPercentage === 0) continue; // practice quiz – answers allowed

      const leaked = quiz.questions.filter((qq) => qq.options.some((o) => o.isCorrect === true));
      expect
        .soft(leaked.map((x) => x.questionId), `${q.name} (${q.id}) exposes isCorrect=true publicly`)
        .toEqual([]);
    }
  });

  test('practice quiz has exactly one correct option for single-choice questions', async ({ anonApi }) => {
    for (const q of quizzes) {
      const quiz = expectOk(await anonApi.get(q.url), QuizArtifact);
      if (quiz.passPercentage !== 0) continue;
      for (const qq of quiz.questions.filter((x) => x.questionType === 'mcq-sca')) {
        const correct = qq.options.filter((o) => o.isCorrect === true).length;
        expect.soft(correct, `${q.name}/${qq.questionId} should have 1 correct option`).toBe(1);
      }
    }
  });
});
