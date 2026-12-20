import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CheckCircle2, RefreshCw, Sparkles, WifiOff, X } from 'lucide-react';
import { MedalBadge } from './MedalBadge';
import { getAchievementDef } from '../lib/achievements';
import { haptic } from '../lib/audioHaptics';
import { fm } from '../lib/metrics';
import type { FinishWorkoutOverlayState } from '../types/trazik';

interface WorkoutFinishOverlayProps {
  state: FinishWorkoutOverlayState | null;
  onRetry: () => void;
  onDismissError: () => void;
  onCloseDone: () => void;
}

export function WorkoutFinishOverlay({
  state,
  onRetry,
  onDismissError,
  onCloseDone,
}: WorkoutFinishOverlayProps) {
  const reducedMotion = useReducedMotion();

  if (!state) return null;

  const firstNewId = state.unlockedIds[0] || null;
  const primaryMedal = firstNewId ? getAchievementDef(firstNewId) : null;
  const extraMedals = state.unlockedIds.slice(1).map((id) => getAchievementDef(id));

  return (
    <AnimatePresence>
      <motion.div
        key="finish-overlay"
        initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
        transition={{ duration: reducedMotion ? 0.01 : 0.22 }}
        role="dialog"
        aria-modal="true"
        aria-label="Finalización de entrenamiento"
        onClick={() => {
          if (state.phase === 'done') {
            haptic('light');
            onCloseDone();
          }
        }}
        className="fixed inset-0 z-[80] bg-[var(--bg)]/95 backdrop-blur-xl flex items-center justify-center p-5 pt-[env(safe-area-inset-top,20px)] pb-[env(safe-area-inset-bottom,20px)]"
      >
        {state.phase === 'saving' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm text-center space-y-6"
          >
            <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
              {!reducedMotion && (
                <motion.span
                  animate={{ rotate: 360 }}
                  transition={{ repeat: Infinity, duration: 1.35, ease: 'linear' }}
                  className="absolute inset-0 rounded-full border-[3px] border-[var(--ac)]/20 border-t-[var(--ac)] border-r-[var(--ac2)]"
                />
              )}
              <span className="w-16 h-16 rounded-full bg-[var(--surface-2)] border border-[var(--line-strong)] flex items-center justify-center text-[var(--ac2)]">
                <CheckCircle2 className="w-8 h-8" />
              </span>
            </div>

            <div className="space-y-2">
              <h2 className="font-display text-2xl font-extrabold tracking-tight text-[var(--tx)]">
                Guardando tu entrenamiento…
              </h2>
              {!state.isCoachView && (
                <p className="text-sm text-[var(--mut)] tabular-nums">
                  Duración registrada: <b className="text-[var(--tx)]">{fm(state.durationSec)}</b>
                </p>
              )}
            </div>
          </div>
        )}

        {state.phase === 'error' && (
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.2 }}
            className="tf-card w-full max-w-sm p-6 text-center space-y-5"
          >
            <span className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
              <WifiOff className="w-7 h-7" />
            </span>

            <div className="space-y-1.5">
              <h2 className="font-display text-xl font-bold text-[var(--tx)]">
                No se pudo completar el guardado
              </h2>
              <p className="text-sm text-[var(--mut)] leading-relaxed">
                {state.isCoachView ? (
                  'Hubo un problema de conexión temporal. No se perdió ningún dato para que puedas reintentarlo.'
                ) : (
                  <>
                    Hubo un problema de conexión temporal. Tu tiempo de entrenamiento (
                    <b className="text-[var(--tx)] tabular-nums">{fm(state.durationSec)}</b>) sigue
                    guardado de forma segura para que puedas reintentarlo.
                  </>
                )}
              </p>
              {state.errorMsg && (
                <p className="text-xs text-[var(--mut)]/80 pt-1">{state.errorMsg}</p>
              )}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  haptic('medium');
                  onRetry();
                }}
                className="tf-btn-pri w-full min-h-[48px] rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Reintentar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  haptic('light');
                  onDismissError();
                }}
                className="tf-tap w-full min-h-[44px] rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] text-sm font-semibold cursor-pointer"
              >
                Volver a la sesión
              </button>
            </div>
          </motion.div>
        )}

        {state.phase === 'done' && (
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.26, ease: [0.16, 1, 0.3, 1] }}
            className="tf-card relative w-full max-w-sm p-6 text-center space-y-5"
          >
            <button
              type="button"
              onClick={() => {
                haptic('light');
                onCloseDone();
              }}
              aria-label="Cerrar"
              className="tf-tap absolute top-3.5 right-3.5 w-9 h-9 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] flex items-center justify-center text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {state.isCoachView ? (
              <>
                <span className="w-16 h-16 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center">
                  <CheckCircle2 className="w-8 h-8" />
                </span>
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl font-extrabold text-[var(--tx)]">
                    Entrenamiento completado
                  </h2>
                  <p className="text-sm text-[var(--mut)]">
                    {state.session.user} · {state.session.name || 'Sesión'}
                  </p>
                  <p className="text-sm font-semibold text-emerald-400 pt-1">
                    {state.alreadyCompleted
                      ? 'Esta sesión ya estaba registrada como completada.'
                      : 'Sesión guardada como completada.'}
                  </p>
                </div>
              </>
            ) : primaryMedal ? (
              <>
                <div className="space-y-2 pt-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--ac2)]">
                    <Sparkles className="w-3.5 h-3.5" />
                    Logro completado
                  </span>
                  <motion.div
                    initial={reducedMotion ? { scale: 1 } : { scale: 0.78, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.32,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                    className="flex justify-center py-1"
                  >
                    <MedalBadge id={primaryMedal.id} unlocked size="lg" />
                  </motion.div>
                </div>

                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl font-extrabold text-[var(--tx)]">
                    {primaryMedal.title}
                  </h2>
                  <p className="text-sm text-[var(--mut)] leading-relaxed">
                    {primaryMedal.message}
                  </p>
                </div>

                {extraMedals.length > 0 && (
                  <div className="pt-2 border-t border-[var(--line)]/60 space-y-2">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--mut)]">
                      También desbloqueaste
                    </span>
                    <div className="flex flex-wrap justify-center gap-3">
                      {extraMedals.map((m) => (
                        <div key={m.id} className="flex items-center gap-2 text-left">
                          <MedalBadge id={m.id} unlocked size="sm" />
                          <span className="text-xs font-bold text-[var(--tx)]">{m.title}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="text-xs text-[var(--mut)] tabular-nums pt-1">
                  Duración: <b className="text-[var(--tx)]">{fm(state.durationSec)}</b> ·{' '}
                  {state.totalWorkouts} entrenamiento{state.totalWorkouts === 1 ? '' : 's'}
                </div>
              </>
            ) : (
              <>
                <div className="flex justify-center pt-1">
                  <span className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center">
                    <CheckCircle2 className="w-8 h-8" />
                  </span>
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl font-extrabold text-[var(--tx)]">
                    {state.alreadyCompleted
                      ? 'Sesión ya registrada'
                      : '¡Entrenamiento completado!'}
                  </h2>
                  <p className="text-sm text-[var(--mut)] leading-relaxed">
                    {state.alreadyCompleted
                      ? 'Esta sesión ya había sido guardada como completada.'
                      : '¡Gran trabajo! Cada sesión suma para tus próximas medallas.'}
                  </p>
                </div>
                <div className="text-xs text-[var(--mut)] tabular-nums">
                  Duración: <b className="text-[var(--tx)]">{fm(state.durationSec)}</b> ·{' '}
                  {state.totalWorkouts} entrenamiento{state.totalWorkouts === 1 ? '' : 's'}
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                haptic('light');
                onCloseDone();
              }}
              className="tf-btn-pri w-full min-h-[48px] rounded-2xl text-sm font-bold cursor-pointer"
            >
              Continuar
            </button>
          </motion.div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
