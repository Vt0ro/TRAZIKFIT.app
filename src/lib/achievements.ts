import { add, iso, mon, pd } from './metrics';
import { isSessionFullyDone } from './notifications';
import type {
  AchievementDefinition,
  AchievementId,
  AchievementUnlock,
  TrainingSession,
  UserAchievements,
} from '../types/trazik';

export const ACHIEVEMENTS_CATALOG: AchievementDefinition[] = [
  {
    id: 'first_workout',
    title: 'Primer Paso',
    shortDesc: 'Completa tu primer entrenamiento.',
    message: '¡El primer paso es el que abre el camino! Ya arrancaste con todo.',
    category: 'first',
    target: 1,
    accent: '#A259FF',
  },
  {
    id: 'weekly_streak',
    title: 'Semana Perfecta',
    shortDesc: 'Completa todas las sesiones planificadas de una semana.',
    message: '¡Semana impecable! Cumpliste con todo tu plan sin excusas.',
    category: 'streak',
    accent: '#34d399',
  },
  {
    id: 'monthly_streak',
    title: 'Mes Imparable',
    shortDesc: 'Completa todas las sesiones planificadas de un mes.',
    message: '¡Disciplina de élite! Completaste cada sesión de tu mes en el calendario.',
    category: 'streak',
    accent: '#fbbf24',
  },
  {
    id: 'milestone_5',
    title: 'En Ritmo',
    shortDesc: 'Alcanza 5 entrenamientos completados.',
    message: '¡Cinco sesiones listas! Tu hábito de entrenamiento ya tomó impulso.',
    category: 'milestone',
    target: 5,
    accent: '#38bdf8',
  },
  {
    id: 'milestone_10',
    title: 'Doble Dígito',
    shortDesc: 'Alcanza 10 entrenamientos completados.',
    message: '¡Diez entrenamientos cumplidos! La constancia ya se nota en cada serie.',
    category: 'milestone',
    target: 10,
    accent: '#c084fc',
  },
  {
    id: 'milestone_25',
    title: 'Imparable',
    shortDesc: 'Alcanza 25 entrenamientos completados.',
    message: '¡Veinticinco entrenamientos completados! Compromiso y fuerza a otro nivel.',
    category: 'milestone',
    target: 25,
    accent: '#f59e0b',
  },
];

export function getAchievementDef(id: AchievementId): AchievementDefinition {
  return ACHIEVEMENTS_CATALOG.find((a) => a.id === id) || ACHIEVEMENTS_CATALOG[0];
}

export function isSessionCompleted(s: TrainingSession | null | undefined): boolean {
  if (!s) return false;
  return (
    s.status === 'completed' ||
    Boolean(s.completedAt) ||
    Boolean(s.finishedAt) ||
    isSessionFullyDone(s)
  );
}

export function isWorkoutInProgress(s: TrainingSession | null | undefined): boolean {
  if (!s || isSessionCompleted(s)) return false;
  return Boolean(s.tm?.st) || (s.tm?.acc ?? 0) > 0;
}

export function computeSessionElapsedSec(s: TrainingSession, now = Date.now()): number {
  const savedDuration =
    typeof s.durationSec === 'number' && Number.isFinite(s.durationSec) && s.durationSec > 0
      ? s.durationSec
      : 0;
  const tmAcc = Number(s.tm?.acc || 0);
  const tmRun = s.tm?.st ? Math.max(0, (now - s.tm.st) / 1000) : 0;
  return Math.max(0, Math.round(Math.max(savedDuration, tmAcc + tmRun)));
}

export function createEmptyAchievements(): UserAchievements {
  return {
    v: 1,
    countedSessionIds: [],
    unlocked: {},
    updatedAt: 0,
  };
}

export function sanitizeAchievements(raw: unknown): UserAchievements {
  if (!raw || typeof raw !== 'object') return createEmptyAchievements();
  const obj = raw as Record<string, unknown>;
  const validIds = new Set<string>(ACHIEVEMENTS_CATALOG.map((a) => a.id));

  const countedSessionIds = Array.isArray(obj.countedSessionIds)
    ? Array.from(
        new Set(
          obj.countedSessionIds
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x) => x.trim().slice(0, 128))
        )
      )
    : [];

  const unlocked: Partial<Record<AchievementId, AchievementUnlock>> = {};
  if (obj.unlocked && typeof obj.unlocked === 'object') {
    for (const [k, v] of Object.entries(obj.unlocked as Record<string, unknown>)) {
      if (!validIds.has(k) || !v || typeof v !== 'object') continue;
      const item = v as Record<string, unknown>;
      unlocked[k as AchievementId] = {
        unlockedAt: Number(item.unlockedAt || 0) || Date.now(),
        ...(typeof item.sessionId === 'string' && item.sessionId
          ? { sessionId: item.sessionId.slice(0, 128) }
          : {}),
        ...(typeof item.detail === 'string' && item.detail
          ? { detail: item.detail.slice(0, 140) }
          : {}),
      };
    }
  }

  return {
    v: Number(obj.v || 1) || 1,
    countedSessionIds,
    unlocked,
    ...(obj.retroactiveOptIn === true ? { retroactiveOptIn: true } : {}),
    ...(typeof obj.retroactiveAt === 'number' && obj.retroactiveAt > 0
      ? { retroactiveAt: obj.retroactiveAt }
      : {}),
    updatedAt: Number(obj.updatedAt || 0) || 0,
  };
}

export function getWeekBounds(dateStr: string): { start: string; end: string } {
  const m = mon(pd(dateStr));
  return {
    start: iso(m),
    end: iso(add(m, 6)),
  };
}

export function getMonthKey(dateStr: string): string {
  return /^\d{4}-\d{2}/.test(dateStr) ? dateStr.slice(0, 7) : '';
}

function isWeekFullyCompleted(
  weekSessions: TrainingSession[],
  extraCompletedId?: string
): boolean {
  if (weekSessions.length === 0) return false;
  return weekSessions.every(
    (s) => (extraCompletedId && s.id === extraCompletedId) || isSessionCompleted(s)
  );
}

function isMonthFullyCompleted(
  monthSessions: TrainingSession[],
  extraCompletedId?: string
): boolean {
  if (monthSessions.length === 0) return false;
  return monthSessions.every(
    (s) => (extraCompletedId && s.id === extraCompletedId) || isSessionCompleted(s)
  );
}

export interface EvaluateAchievementResult {
  nextAchievements: UserAchievements;
  newlyUnlocked: AchievementId[];
  totalWorkouts: number;
}

/**
 * Evaluates and grants achievements inside the same atomic Firestore transaction
 * when finishing a workout.
 * - Counts ONLY sessions registered in `countedSessionIds` (plus `completedSession.id`).
 * - Weekly and monthly streaks are evaluated strictly against planned sessions currently
 *   present in the calendar; rest days (0 sessions) or coach-deleted sessions do not break streaks.
 */
export function evaluateAchievementsForSession(params: {
  current: UserAchievements | null | undefined;
  completedSession: TrainingSession;
  plannedSessions: TrainingSession[];
  now?: number;
}): EvaluateAchievementResult {
  const now = params.now ?? Date.now();
  const base = sanitizeAchievements(params.current);
  const sid = params.completedSession.id;

  const countedSet = new Set<string>(base.countedSessionIds);
  const alreadyCounted = countedSet.has(sid);
  if (!alreadyCounted) {
    countedSet.add(sid);
  }
  const nextCountedIds = Array.from(countedSet);
  const totalWorkouts = nextCountedIds.length;

  const nextUnlocked: Partial<Record<AchievementId, AchievementUnlock>> = {
    ...base.unlocked,
  };
  const newlyUnlocked: AchievementId[] = [];

  const grant = (id: AchievementId, detail?: string) => {
    if (nextUnlocked[id]) return;
    nextUnlocked[id] = {
      unlockedAt: now,
      sessionId: sid,
      ...(detail ? { detail } : {}),
    };
    newlyUnlocked.push(id);
  };

  if (totalWorkouts >= 1) grant('first_workout');
  if (totalWorkouts >= 5) grant('milestone_5');
  if (totalWorkouts >= 10) grant('milestone_10');
  if (totalWorkouts >= 25) grant('milestone_25');

  const sameSportSessions = params.plannedSessions.filter(
    (s) =>
      (!params.completedSession.sport || s.sport === params.completedSession.sport) &&
      (!params.completedSession.user || s.user === params.completedSession.user || s.id === sid)
  );

  // Merge completedSession in case it's not yet updated in plannedSessions snapshot
  const mergedMap = new Map<string, TrainingSession>();
  sameSportSessions.forEach((s) => mergedMap.set(s.id, s));
  mergedMap.set(sid, { ...params.completedSession, status: 'completed', completedAt: now });
  const mergedSessions = Array.from(mergedMap.values());

  // Weekly streak check against planned sessions in this calendar week (Mon-Sun)
  const { start, end } = getWeekBounds(params.completedSession.date);
  const weekSessions = mergedSessions.filter((s) => s.date >= start && s.date <= end);
  if (isWeekFullyCompleted(weekSessions, sid)) {
    grant('weekly_streak', `Semana del ${start.slice(8, 10)}/${start.slice(5, 7)}`);
  }

  // Monthly streak check against planned sessions in this calendar month (YYYY-MM)
  const ym = getMonthKey(params.completedSession.date);
  if (ym) {
    const monthSessions = mergedSessions.filter((s) => s.date.startsWith(ym));
    if (isMonthFullyCompleted(monthSessions, sid)) {
      grant('monthly_streak', `Mes ${ym.slice(5, 7)}/${ym.slice(0, 4)}`);
    }
  }

  return {
    nextAchievements: {
      ...base,
      v: 1,
      countedSessionIds: nextCountedIds,
      unlocked: nextUnlocked,
      updatedAt: now,
    },
    newlyUnlocked,
    totalWorkouts,
  };
}

/**
 * Optional separate retroactive evaluation ONLY when explicitly authorized by the user.
 * Never mutates legacy session documents; reads existing completed sessions and awards
 * eligible medals without duplication.
 */
export function evaluateLegacyAchievements(params: {
  current: UserAchievements | null | undefined;
  allSessions: TrainingSession[];
  sport?: string;
  user?: string;
  now?: number;
}): {
  nextAchievements: UserAchievements;
  newlyUnlocked: AchievementId[];
  addedSessionsCount: number;
} {
  const now = params.now ?? Date.now();
  const base = sanitizeAchievements(params.current);
  const filtered = params.allSessions.filter(
    (s) =>
      (!params.sport || s.sport === params.sport) &&
      (!params.user || s.user === params.user)
  );
  const completedList = filtered.filter((s) => isSessionCompleted(s));
  const countedSet = new Set<string>(base.countedSessionIds);
  let addedSessionsCount = 0;
  completedList.forEach((s) => {
    if (!countedSet.has(s.id)) {
      countedSet.add(s.id);
      addedSessionsCount++;
    }
  });
  const nextCountedIds = Array.from(countedSet);
  const totalWorkouts = nextCountedIds.length;
  const nextUnlocked: Partial<Record<AchievementId, AchievementUnlock>> = {
    ...base.unlocked,
  };
  const newlyUnlocked: AchievementId[] = [];

  const grant = (id: AchievementId, detail?: string) => {
    if (nextUnlocked[id]) return;
    nextUnlocked[id] = {
      unlockedAt: now,
      ...(detail ? { detail } : {}),
    };
    newlyUnlocked.push(id);
  };

  if (totalWorkouts >= 1) grant('first_workout');
  if (totalWorkouts >= 5) grant('milestone_5');
  if (totalWorkouts >= 10) grant('milestone_10');
  if (totalWorkouts >= 25) grant('milestone_25');

  // Group planned sessions by week & month to check completed planned weeks/months
  const byWeek = new Map<string, TrainingSession[]>();
  const byMonth = new Map<string, TrainingSession[]>();
  filtered.forEach((s) => {
    const wb = getWeekBounds(s.date).start;
    if (!byWeek.has(wb)) byWeek.set(wb, []);
    byWeek.get(wb)!.push(s);
    const mk = getMonthKey(s.date);
    if (mk) {
      if (!byMonth.has(mk)) byMonth.set(mk, []);
      byMonth.get(mk)!.push(s);
    }
  });

  for (const [wkStart, list] of byWeek.entries()) {
    if (isWeekFullyCompleted(list)) {
      grant('weekly_streak', `Semana del ${wkStart.slice(8, 10)}/${wkStart.slice(5, 7)}`);
      break;
    }
  }
  for (const [mk, list] of byMonth.entries()) {
    if (isMonthFullyCompleted(list)) {
      grant('monthly_streak', `Mes ${mk.slice(5, 7)}/${mk.slice(0, 4)}`);
      break;
    }
  }

  return {
    nextAchievements: {
      ...base,
      v: 1,
      countedSessionIds: nextCountedIds,
      unlocked: nextUnlocked,
      retroactiveOptIn: true,
      retroactiveAt: now,
      updatedAt: now,
    },
    newlyUnlocked,
    addedSessionsCount,
  };
}

export function getLegacyCompletedCount(
  sessions: TrainingSession[],
  achievements: UserAchievements | null | undefined,
  sport?: string,
  user?: string
): number {
  const counted = new Set(achievements?.countedSessionIds || []);
  return sessions.filter(
    (s) =>
      (!sport || s.sport === sport) &&
      (!user || s.user === user) &&
      isSessionCompleted(s) &&
      !counted.has(s.id)
  ).length;
}

export interface StreakSummary {
  completedWeeks: number;
  currentWeekStreak: number;
  completedMonths: number;
}

export function computeStreakSummary(
  sessions: TrainingSession[],
  sport?: string,
  user?: string
): StreakSummary {
  const filtered = sessions.filter(
    (s) => (!sport || s.sport === sport) && (!user || s.user === user)
  );

  const byWeek = new Map<string, TrainingSession[]>();
  const byMonth = new Map<string, TrainingSession[]>();

  filtered.forEach((s) => {
    const wb = getWeekBounds(s.date).start;
    if (!byWeek.has(wb)) byWeek.set(wb, []);
    byWeek.get(wb)!.push(s);

    const mk = getMonthKey(s.date);
    if (mk) {
      if (!byMonth.has(mk)) byMonth.set(mk, []);
      byMonth.get(mk)!.push(s);
    }
  });

  const sortedWeeks = Array.from(byWeek.keys()).sort();
  let completedWeeks = 0;
  let runningStreak = 0;
  let bestTailStreak = 0;

  sortedWeeks.forEach((wk) => {
    const ok = isWeekFullyCompleted(byWeek.get(wk)!);
    if (ok) {
      completedWeeks++;
      runningStreak++;
      bestTailStreak = runningStreak;
    } else {
      runningStreak = 0;
    }
  });

  let completedMonths = 0;
  byMonth.forEach((list) => {
    if (isMonthFullyCompleted(list)) completedMonths++;
  });

  return {
    completedWeeks,
    currentWeekStreak: bestTailStreak,
    completedMonths,
  };
}
