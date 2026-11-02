import { group, sleep } from 'k6';
import { CFG } from './config.ts';
import { api, ensureSession, S, TD } from './api.ts';

/** Realistic pause, scaled by THINK (0 = no pauses). */
function think(min: number, max: number) {
  if (CFG.think > 0) sleep((min + Math.random() * (max - min)) * CFG.think);
}

function telemetry(pageid: string) {
  for (let i = 0; i < CFG.telemetryPerStep; i++) api.telemetry(pageid);
}

/**
 * One learner session, modelled on the HAR: public home → login → home → course →
 * learn (progress writes) → quiz → forum, with telemetry throughout.
 * Call counts per step follow the HAR; PROGRESS_UPDATES and TELEMETRY_PER_STEP scale the heavy ones.
 */
export function learnerSession() {
  group('01 public home', () => {
    api.publicCourseSearch();
    if (CFG.telemetryPerStep > 0) api.publicTelemetry('public-home');
    think(1, 3);
  });

  group('02 login', () => {
    ensureSession(); // once per virtual user — later iterations reuse the session cookie
  });

  group('03 home', () => {
    api.me();
    api.formRead();
    api.formRead();
    api.playlistSearch();
    api.enrolmentList();
    api.userRead();
    api.playlistSearch();
    api.formRead();
    telemetry('home');
    think(2, 5);
  });

  group('04 open course', () => {
    api.hierarchy();
    api.progressRead();
    api.ratingsSummary();
    api.ratingsRead();
    api.contentRead(TD.content.pdf);
    telemetry('course-toc');
    think(2, 5);
  });

  group('05 learn', () => {
    api.contentRead(TD.content.video);
    api.progressUpdateV2(TD.content.video);
    for (let i = 1; i <= CFG.progressUpdates; i++) {
      const pct = Math.min(100, Math.round((i / CFG.progressUpdates) * 100));
      api.progressUpdateV3(TD.content.pdf, pct);
      if (i % 4 === 0) api.progressRead();
      telemetry('player');
      think(3, 8);
    }
    api.progressRead();
  });

  group('06 quiz', () => {
    for (const url of S.quizUrls) {
      api.quiz(url);
      telemetry('quiz');
      think(2, 4);
    }
  });

  group('07 forum', () => {
    api.forumRead();
    if (S.cid) {
      api.categoryList();
      api.forumTags();
    }
    if (S.userName) api.discussionUser();
    telemetry('discussion');
    think(2, 5);
  });

  // Smoke always saves the profile so every endpoint is exercised at least once.
  if (CFG.profile === 'smoke' || Math.random() < CFG.profileUpdateRate) {
    group('08 profile save', () => {
      api.userUpdate();
      think(1, 3);
    });
  }
}
