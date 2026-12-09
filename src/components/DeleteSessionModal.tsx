import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { BottomSheet } from './BottomSheet';
import { haptic } from '../lib/audioHaptics';
import { isSessionCompleted } from '../lib/achievements';
import { fdate } from '../lib/metrics';
import type { ResolvedOS, TrainingSession } from '../types/trazik';

interface DeleteSessionModalProps {
  session: TrainingSession | null;
  os: ResolvedOS;
  busy: boolean;
  errorMsg?: string;
  onClose: () => void;
  onConfirmDelete: (session: TrainingSession) => void;
}

export function DeleteSessionModal({
  session,
  os,
  busy,
  errorMsg,
  onClose,
  onConfirmDelete,
}: DeleteSessionModalProps) {
  if (!session) return null;

  const completed = isSessionCompleted(session);

  return (
    <BottomSheet
      open={Boolean(session)}
      onClose={() => {
        if (!busy) onClose();
      }}
      os={os}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <span
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              completed
                ? 'bg-amber-500/15 text-amber-400'
                : 'bg-[var(--danger)]/15 text-[var(--danger)]'
            }`}
          >
            {completed ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-bold leading-snug">
              {completed ? 'Sesión ya completada' : 'Eliminar sesión del calendario'}
            </h3>
            <p className="text-xs text-[var(--mut)] mt-0.5 truncate">
              {session.name || 'Sesión'} · {fdate(session.date)}
            </p>
          </div>
        </div>

        {completed ? (
          <>
            <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-sm text-[var(--tx)] leading-relaxed space-y-1">
              <p className="font-semibold text-amber-300">
                No se puede eliminar una sesión ya completada.
              </p>
              <p className="text-xs text-[var(--mut)]">
                Esta sesión ya fue finalizada y se mantiene protegida en el historial del
                entrenado.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="tf-tap w-full min-h-[46px] rounded-xl border border-[var(--line)] bg-[var(--surface-2)] text-sm font-semibold cursor-pointer"
            >
              Entendido
            </button>
          </>
        ) : (
          <>
            <div className="rounded-2xl border border-[var(--danger)]/35 bg-[var(--danger)]/10 p-3.5 text-sm text-[var(--tx)] leading-relaxed space-y-1.5">
              <p className="font-medium">
                ¿Eliminar la sesión del {fdate(session.date)} de {session.user}? Esta acción no se
                puede deshacer.
              </p>
              <p className="text-xs text-[var(--mut)]">
                Solo se eliminará este día del calendario; las demás sesiones de la planificación
                repetida o mensual no se tocarán.
              </p>
            </div>

            {errorMsg && (
              <p className="text-xs text-[var(--danger)] font-medium px-1">{errorMsg}</p>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="tf-tap flex-1 min-h-[46px] rounded-xl border border-[var(--line)] bg-[var(--surface-2)] text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  haptic('medium');
                  onConfirmDelete(session);
                }}
                className="tf-tap flex-1 min-h-[46px] rounded-xl bg-[var(--danger)] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                <span>{busy ? 'Eliminando…' : 'Eliminar sesión'}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
