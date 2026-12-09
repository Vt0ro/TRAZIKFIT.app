import { useMemo, useState } from 'react';
import { Award, Check, Lock } from 'lucide-react';
import { MedalBadge } from './MedalBadge';
import {
  ACHIEVEMENTS_CATALOG,
  computeStreakSummary,
  getLegacyCompletedCount,
  sanitizeAchievements,
} from '../lib/achievements';
import { haptic } from '../lib/audioHaptics';
import { fdateShort } from '../lib/metrics';
import type { AppState } from '../types/trazik';

interface AchievementsSectionProps {
  S: AppState;
  onAuthorizeLegacyCount?: () => Promise<void> | void;
}

export function AchievementsSection({
  S,
  onAuthorizeLegacyCount,
}: AchievementsSectionProps) {
  const [confirmLegacy, setConfirmLegacy] = useState(false);
  const [legacyBusy, setLegacyBusy] = useState(false);

  const achievements = useMemo(
    () => sanitizeAchievements(S.achievements),
    [S.achievements]
  );

  const totalWorkouts = achievements.countedSessionIds.length;
  const streaks = useMemo(
    () => computeStreakSummary(S.sessions, S.sport, S.user),
    [S.sessions, S.sport, S.user]
  );
  const legacyCount = useMemo(
    () => getLegacyCompletedCount(S.sessions, achievements, S.sport, S.user),
    [S.sessions, achievements, S.sport, S.user]
  );

  const unlockedCount = ACHIEVEMENTS_CATALOG.filter(
    (def) => Boolean(achievements.unlocked[def.id])
  ).length;

  return (
    <section aria-label="Mis logros" className="tf-card p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-[var(--ac)]/20 text-[var(--ac2)] flex items-center justify-center shrink-0">
              <Award className="w-4 h-4" />
            </span>
            <b className="text-base font-bold text-[var(--tx)]">Mis logros</b>
          </div>
          <p className="text-xs text-[var(--mut)] mt-1">
            Solo tú puedes ver tus medallas. Los días libres o sesiones eliminadas no rompen tu
            racha.
          </p>
        </div>
        <span className="text-xs font-bold text-[var(--ac2)] tabular-nums shrink-0 pt-1">
          {unlockedCount}/{ACHIEVEMENTS_CATALOG.length}
        </span>
      </div>

      {/* Personal Summary Metrics */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-[var(--surface-2)] p-2.5 text-center">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--mut)]">
            Sesiones
          </span>
          <b className="block text-lg font-extrabold tabular-nums text-[var(--tx)] mt-0.5">
            {totalWorkouts}
          </b>
        </div>
        <div className="rounded-xl bg-[var(--surface-2)] p-2.5 text-center">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--mut)]">
            Semanas 100%
          </span>
          <b className="block text-lg font-extrabold tabular-nums text-[var(--tx)] mt-0.5">
            {streaks.completedWeeks}
          </b>
        </div>
        <div className="rounded-xl bg-[var(--surface-2)] p-2.5 text-center">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--mut)]">
            Meses 100%
          </span>
          <b className="block text-lg font-extrabold tabular-nums text-[var(--tx)] mt-0.5">
            {streaks.completedMonths}
          </b>
        </div>
      </div>

      {/* Medals Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {ACHIEVEMENTS_CATALOG.map((def) => {
          const unlock = achievements.unlocked[def.id];
          const unlocked = Boolean(unlock);
          const unlockDateStr = unlock?.unlockedAt
            ? new Date(unlock.unlockedAt).toISOString().slice(0, 10)
            : '';

          let progressLabel = 'Por desbloquear';
          if (!unlocked && def.target) {
            progressLabel = `${Math.min(totalWorkouts, def.target)}/${def.target}`;
          } else if (!unlocked && def.id === 'weekly_streak') {
            progressLabel = 'Completa 1 semana planificada';
          } else if (!unlocked && def.id === 'monthly_streak') {
            progressLabel = 'Completa 1 mes planificado';
          }

          return (
            <div
              key={def.id}
              className={`rounded-2xl border p-3 flex items-center gap-3 ${
                unlocked
                  ? 'border-[var(--ac2)]/35 bg-[var(--surface-2)]/85'
                  : 'border-[var(--line)] bg-[var(--surface-2)]/35 opacity-80'
              }`}
            >
              <MedalBadge id={def.id} unlocked={unlocked} size="sm" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <b className="text-sm font-bold text-[var(--tx)] truncate">{def.title}</b>
                  {unlocked ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Lock className="w-3 h-3 text-[var(--mut)] shrink-0" />
                  )}
                </div>
                <p className="text-[11.5px] text-[var(--mut)] leading-snug">{def.shortDesc}</p>
                <span
                  className={`block text-[10.5px] font-semibold tabular-nums pt-0.5 ${
                    unlocked ? 'text-emerald-400' : 'text-[var(--ac2)]'
                  }`}
                >
                  {unlocked
                    ? `Obtenida${unlockDateStr ? ` · ${fdateShort(unlockDateStr)}` : ''}`
                    : progressLabel}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Optional separate step with explicit authorization for legacy sessions */}
      {legacyCount > 0 && !achievements.retroactiveOptIn && onAuthorizeLegacyCount && (
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-2)]/65 p-3.5 space-y-2.5">
          <div className="space-y-1">
            <b className="block text-xs font-bold text-[var(--tx)]">
              Sesiones anteriores disponibles ({legacyCount})
            </b>
            <p className="text-[11.5px] text-[var(--mut)] leading-relaxed">
              Tienes {legacyCount} entrenamiento{legacyCount === 1 ? '' : 's'} completado
              {legacyCount === 1 ? '' : 's'} antes de esta función. Si quieres, puedes contarlos
              para tus medallas sin modificar tus registros anteriores.
            </p>
          </div>
          {confirmLegacy ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={legacyBusy}
                onClick={async () => {
                  haptic('success');
                  setLegacyBusy(true);
                  try {
                    await onAuthorizeLegacyCount();
                    setConfirmLegacy(false);
                  } finally {
                    setLegacyBusy(false);
                  }
                }}
                className="tf-btn-pri flex-1 min-h-[40px] rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {legacyBusy ? 'Contando…' : 'Autorizar y contar ahora'}
              </button>
              <button
                type="button"
                disabled={legacyBusy}
                onClick={() => setConfirmLegacy(false)}
                className="min-h-[40px] px-3.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                haptic('light');
                setConfirmLegacy(true);
              }}
              className="tf-tap w-full min-h-[40px] rounded-xl border border-[var(--ac2)]/35 bg-[var(--ac)]/15 text-xs font-semibold text-[var(--ac2)] cursor-pointer"
            >
              Contar entrenamientos anteriores (opcional)
            </button>
          )}
        </div>
      )}
    </section>
  );
}
