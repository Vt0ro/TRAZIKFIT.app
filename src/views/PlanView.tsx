import { useEffect, useRef, useState } from 'react';
import { Reorder, useDragControls } from 'motion/react';
import {
  ChevronRight,
  ClipboardPaste,
  Copy,
  Eye,
  GripVertical,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Timer,
  Trash2,
  Upload,
  Weight,
  X,
} from 'lucide-react';
import { haptic, unlockAudio } from '../lib/audioHaptics';
import { WD, exFrom, iso, mon, nz, pRest, pd, secs, todayStr, uid } from '../lib/metrics';
import type {
  AnnexItem,
  AppState,
  Block,
  CircuitIntervalTarget,
  DayPlan,
  MonthPlan,
  PlanExercise,
} from '../types/trazik';

interface PlanViewProps {
  S: AppState;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  onOpenImport: () => void;
  onApplyPlan: (startDate: string, weeks: number) => void;
  onStartCircuitIntervals: (target: CircuitIntervalTarget) => void;
  onUploadAnnexImage?: (
    monthId: string,
    annexId: string,
    blob: Blob,
    fallbackDataUrl: string
  ) => Promise<string>;
  onDeleteMonth?: (monthIndex: number) => void;
  onDeleteAnnex?: (annexId: string) => void;
  onBulkUpdateWeights?: (
    scope: 'month' | 'all',
    updatesByNormalizedName: Record<string, string>,
    syncCalendar: boolean
  ) => void;
  onSyncDayToCalendar?: (month: MonthPlan, dayIndex: number) => void;
}

interface CopiedDayClip {
  fromMonthId: string;
  fromMonthName: string;
  day: DayPlan;
  annexes: AnnexItem[];
}

interface CopiedBlockClip {
  fromLabel: string;
  block: Block;
  annexes: AnnexItem[];
}

function collectAnnexesForDay(allAnnex: AnnexItem[], monthId: string, d: DayPlan): AnnexItem[] {
  const names = new Set<string>();
  d.b.forEach((b) => b[1].forEach((x) => names.add(nz(x.n))));
  return allAnnex.filter((a) => a.m === monthId && names.has(nz(a.name)));
}

function collectAnnexesForBlock(allAnnex: AnnexItem[], monthId: string, b: Block): AnnexItem[] {
  const names = new Set<string>();
  b[1].forEach((x) => names.add(nz(x.n)));
  return allAnnex.filter((a) => a.m === monthId && names.has(nz(a.name)));
}

function mergeClonedAnnexes(
  existing: AnnexItem[],
  incoming: AnnexItem[],
  targetMonthId: string
): AnnexItem[] {
  if (!incoming.length) return existing;
  const out = [...existing];
  for (const a of incoming) {
    const dup = out.some(
      (x) =>
        x.m === targetMonthId &&
        nz(x.name) === nz(a.name) &&
        x.kind === a.kind &&
        x.src === a.src
    );
    if (!dup) {
      out.push({
        ...structuredClone(a),
        id: uid(),
        m: targetMonthId,
      });
    }
  }
  return out;
}

function isDayBlankPlaceholder(d: DayPlan): boolean {
  return (
    !(d.t || '').trim() &&
    !(d.note || '').trim() &&
    d.b.every((blk) => blk[1].length === 0)
  );
}

const WEEK_DAYS_ORDERED = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEK_ORDER_INDEX: Record<number, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  0: 6,
};

interface WeeklyDayMoverProps {
  currentMonthId: string;
  days: DayPlan[];
  copiedDay: CopiedDayClip | null;
  moveFeedback: string;
  onMoveDayToWeekday: (fromIndex: number, targetWd: number) => void;
  onJumpToDay: (dayIndex: number) => void;
  onCopyDay: (dayIndex: number) => void;
  onPasteDayToWeekday: (targetWd: number) => void;
  onClearCopiedDay: () => void;
}

function WeeklyDayMover({
  currentMonthId,
  days,
  copiedDay,
  moveFeedback,
  onMoveDayToWeekday,
  onJumpToDay,
  onCopyDay,
  onPasteDayToWeekday,
  onClearCopiedDay,
}: WeeklyDayMoverProps) {
  const [draggingDayIdx, setDraggingDayIdx] = useState<number | null>(null);
  const [hoverWd, setHoverWd] = useState<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const slotRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const resolveWdAtPoint = (x: number, y: number): number | null => {
    for (const wd of WEEK_DAYS_ORDERED) {
      const el = slotRefs.current[wd];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 10 && y <= r.bottom + 10) {
        return wd;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent, dayIdx: number) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointerStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
    setDraggingDayIdx(dayIdx);
    setHoverWd(days[dayIdx]?.wd ?? null);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (draggingDayIdx === null) return;
    const start = pointerStartRef.current;
    if (start && !start.moved) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) {
        start.moved = true;
        haptic('light');
      }
    }
    const target = resolveWdAtPoint(e.clientX, e.clientY);
    if (target !== hoverWd) {
      setHoverWd(target);
    }
  };

  const handlePointerUp = (e: React.PointerEvent, dayIdx: number) => {
    if (draggingDayIdx === null) return;
    const start = pointerStartRef.current;
    const targetWd = resolveWdAtPoint(e.clientX, e.clientY) ?? hoverWd;
    const sourceWd = days[dayIdx]?.wd;
    pointerStartRef.current = null;
    setDraggingDayIdx(null);
    setHoverWd(null);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (!start?.moved) {
      onJumpToDay(dayIdx);
      return;
    }

    if (targetWd !== null && sourceWd !== undefined && targetWd !== sourceWd) {
      haptic('medium');
      onMoveDayToWeekday(dayIdx, targetWd);
    }
  };

  const handlePointerCancel = () => {
    pointerStartRef.current = null;
    setDraggingDayIdx(null);
    setHoverWd(null);
  };

  const draggedDay = draggingDayIdx !== null ? days[draggingDayIdx] : null;

  return (
    <div className="tf-card p-3.5 space-y-2.5 border-[var(--ac2)]/25">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <b className="text-xs font-bold block text-[var(--tx)]">
            Organizador semanal
          </b>
          <span className="text-[11px] text-[var(--mut)] block leading-tight">
            Desliza un día para moverlo o copia y pega una sesión en cualquier día.
          </span>
        </div>
        {moveFeedback && (
          <span className="text-[11px] font-semibold text-emerald-400 shrink-0">
            {moveFeedback}
          </span>
        )}
      </div>

      {copiedDay && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ac2)]/35 bg-[var(--ac)]/12 px-2.5 py-1.5">
          <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-[var(--tx)]">
            <Copy className="w-3.5 h-3.5 text-[var(--ac2)] shrink-0" />
            <span className="truncate">
              Copiado: <b>{copiedDay.day.n}</b>{' '}
              <span className="text-[var(--mut)]">({copiedDay.fromMonthName})</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onClearCopiedDay}
            aria-label="Limpiar día copiado"
            title="Cancelar copia"
            className="w-6 h-6 rounded-lg inline-flex items-center justify-center text-[var(--mut)] hover:text-[var(--tx)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div
        data-no-swipe="true"
        className="grid grid-cols-7 gap-1 sm:gap-1.5 select-none"
      >
        {WEEK_DAYS_ORDERED.map((wd) => {
          const matching = days
            .map((d, idx) => ({ d, idx }))
            .filter(({ d }) => d.wd === wd);
          const isSource = draggedDay?.wd === wd;
          const isTarget =
            draggingDayIdx !== null && hoverWd === wd && !isSource;
          return (
            <div
              key={wd}
              ref={(el) => {
                slotRefs.current[wd] = el;
              }}
              className={`min-h-[82px] sm:min-h-[88px] rounded-xl border p-1 sm:p-1.5 flex flex-col gap-1 transition-all ${
                isTarget
                  ? 'border-[var(--ac2)] bg-[var(--ac)]/22 ring-2 ring-[var(--ac2)]/50 scale-[1.03]'
                  : matching.length > 0
                  ? 'border-[var(--line)] bg-[var(--surface-2)]/70'
                  : 'border-dashed border-[var(--line)]/65 bg-[var(--surface)]/40'
              }`}
            >
              <span
                className={`text-[10px] font-bold uppercase tracking-wide text-center leading-none pt-0.5 ${
                  isTarget ? 'text-[var(--ac2)]' : 'text-[var(--mut)]'
                }`}
              >
                {WD[wd]}
              </span>

              {matching.length === 0 ? (
                copiedDay && draggingDayIdx === null ? (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPasteDayToWeekday(wd);
                    }}
                    aria-label={`Pegar ${copiedDay.day.n} en ${WD[wd]}`}
                    title={`Pegar ${copiedDay.day.n} en ${WD[wd]}`}
                    className="flex-1 rounded-lg border border-dashed border-[var(--ac2)]/55 bg-[var(--ac)]/10 hover:bg-[var(--ac)]/22 text-[var(--ac2)] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer px-0.5"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span className="text-[9px] font-bold leading-none">Pegar</span>
                  </button>
                ) : (
                  <div className="flex-1 flex items-center justify-center">
                    <span
                      className={`text-[9.5px] font-medium text-center leading-tight ${
                        isTarget ? 'text-[var(--tx)]' : 'text-[var(--mut)]/55'
                      }`}
                    >
                      {isTarget ? 'Soltar' : 'Libre'}
                    </span>
                  </div>
                )
              ) : (
                <div className="flex-1 flex flex-col gap-1 min-w-0">
                  {matching.map(({ d, idx }) => {
                    const activeDrag = draggingDayIdx === idx;
                    const isCopiedHere =
                      Boolean(copiedDay) &&
                      copiedDay?.fromMonthId === currentMonthId &&
                      copiedDay.day.wd === d.wd &&
                      copiedDay.day.n === d.n &&
                      copiedDay.day.t === d.t;
                    return (
                      <div key={idx} className="flex-1 flex flex-col gap-1 min-w-0">
                        <div
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) => handlePointerDown(e, idx)}
                          onPointerMove={handlePointerMove}
                          onPointerUp={(e) => handlePointerUp(e, idx)}
                          onPointerCancel={handlePointerCancel}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onJumpToDay(idx);
                            }
                          }}
                          title={`Desliza ${d.n} para moverlo a otro día o toca para ir`}
                          className={`touch-none flex-1 rounded-lg px-1 py-1.5 flex flex-col items-center justify-center text-center cursor-grab active:cursor-grabbing transition-all min-w-0 ${
                            activeDrag
                              ? 'bg-[var(--ac)] text-white shadow-lg scale-[1.06] ring-2 ring-white/40 z-20'
                              : isCopiedHere
                              ? 'bg-[var(--ac)]/28 border border-[var(--ac2)] text-[var(--tx)] ring-1 ring-[var(--ac2)]/40'
                              : 'bg-[var(--ac)]/20 border border-[var(--ac2)]/40 text-[var(--tx)] hover:bg-[var(--ac)]/30'
                          }`}
                        >
                          <span className="text-[10px] font-bold leading-tight truncate w-full">
                            {d.n}
                          </span>
                          {d.t && (
                            <span
                              className={`text-[9px] leading-tight truncate w-full mt-0.5 hidden sm:block ${
                                activeDrag ? 'text-white/90' : 'text-[var(--mut)]'
                              }`}
                            >
                              {d.t}
                            </span>
                          )}
                        </div>
                        {draggingDayIdx === null && (
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onCopyDay(idx);
                            }}
                            aria-label={`Copiar ${d.n} (${WD[d.wd]})`}
                            title={`Copiar sesión de ${d.n}`}
                            className={`h-6 w-full rounded-md inline-flex items-center justify-center gap-0.5 text-[9px] font-semibold transition-colors cursor-pointer ${
                              isCopiedHere
                                ? 'bg-[var(--ac)] text-white'
                                : 'bg-[var(--surface)]/85 border border-[var(--line)]/80 text-[var(--mut)] hover:text-[var(--tx)] hover:border-[var(--ac2)]/50'
                            }`}
                          >
                            <Copy className="w-3 h-3 shrink-0" />
                            <span className="hidden sm:inline leading-none">
                              {isCopiedHere ? 'Copiado' : 'Copiar'}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {copiedDay && draggingDayIdx === null && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onPasteDayToWeekday(wd);
                      }}
                      aria-label={`Pegar ${copiedDay.day.n} en ${WD[wd]}`}
                      title={`Pegar una copia de ${copiedDay.day.n} en ${WD[wd]}`}
                      className="h-6 w-full rounded-md border border-dashed border-[var(--ac2)]/55 bg-[var(--ac)]/12 hover:bg-[var(--ac)]/25 text-[var(--ac2)] inline-flex items-center justify-center gap-0.5 text-[9px] font-semibold transition-colors cursor-pointer"
                    >
                      <ClipboardPaste className="w-3 h-3 shrink-0" />
                      <span className="hidden sm:inline leading-none">Pegar</span>
                    </button>
                  )}
                  {isTarget && (
                    <span className="text-[8.5px] font-semibold text-[var(--ac2)] text-center leading-none">
                      Cambiar
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface PlanDayItemProps {
  dayKey: string;
  d: DayPlan;
  di: number;
  blockKeys: string[];
  M: MonthPlan;
  S: AppState;
  copiedBlock: CopiedBlockClip | null;
  videoDrafts: Record<string, string>;
  setVideoDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  updateMonth: (fn: (m: MonthPlan) => MonthPlan) => void;
  onReorderBlocks: (di: number, nextKeys: string[]) => void;
  onDeleteBlock: (di: number, bi: number) => void;
  onCopyBlock: (di: number, bi: number) => void;
  onPasteBlockIntoDay: (di: number) => void;
  onImageUpload: (di: number, bi: number, xi: number, file: File) => void;
  onStartCircuitIntervals: (target: CircuitIntervalTarget) => void;
  onDeleteAnnex?: (annexId: string) => void;
  onSyncDayToCalendar?: (month: MonthPlan, dayIndex: number) => void;
  onCopyDay: (di: number) => void;
  onDeleteDay: (di: number) => void;
  onMoveDayToWeekday: (di: number, targetWd: number) => void;
  cardRef?: (el: HTMLDivElement | null) => void;
}

function PlanDayItem({
  dayKey,
  d,
  di,
  blockKeys,
  M,
  S,
  copiedBlock,
  videoDrafts,
  setVideoDrafts,
  onUpdateState,
  updateMonth,
  onReorderBlocks,
  onDeleteBlock,
  onCopyBlock,
  onPasteBlockIntoDay,
  onImageUpload,
  onStartCircuitIntervals,
  onDeleteAnnex,
  onSyncDayToCalendar,
  onCopyDay,
  onDeleteDay,
  onMoveDayToWeekday,
  cardRef,
}: PlanDayItemProps) {
  const dragControls = useDragControls();

  return (
    <Reorder.Item
      value={dayKey}
      dragListener={false}
      dragControls={dragControls}
      as="div"
      layout="position"
      whileDrag={{
        scale: 1.01,
        boxShadow: '0 20px 44px -14px rgba(0, 0, 0, 0.55)',
        zIndex: 40,
      }}
      transition={{ type: 'spring', stiffness: 420, damping: 36 }}
      className="tf-card p-4 space-y-3 relative"
    >
      <div ref={cardRef} className="space-y-3 scroll-mt-20">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <button
            type="button"
            onPointerDown={(e) => {
              haptic('light');
              dragControls.start(e);
            }}
            aria-label="Deslizar día para cambiar de lugar"
            title="Arrastra para mover este día completo"
            className="touch-none p-1 -ml-1 text-[var(--mut)] hover:text-[var(--ac2)] cursor-grab active:cursor-grabbing shrink-0"
          >
            <GripVertical className="w-4 h-4" />
          </button>
          <input
            type="text"
            className="tf-input w-20 sm:w-24 px-2.5 sm:px-3 py-2 text-sm font-semibold shrink-0"
            value={d.n}
            onChange={(e) =>
              updateMonth((m) => {
                m.d[di].n = e.target.value;
                return m;
              })
            }
          />
          <input
            type="text"
            className="tf-input flex-1 min-w-0 px-2.5 sm:px-3 py-2 text-sm"
            placeholder="Enfoque del día"
            value={d.t}
            onChange={(e) =>
              updateMonth((m) => {
                m.d[di].t = e.target.value;
                return m;
              })
            }
          />
          <select
            className="tf-input px-2 py-2 text-sm shrink-0"
            value={d.wd}
            aria-label="Día de la semana"
            onChange={(e) => {
              const targetWd = +e.target.value;
              if (targetWd !== d.wd) {
                haptic('light');
                onMoveDayToWeekday(di, targetWd);
              }
            }}
          >
            {WEEK_DAYS_ORDERED.map((w) => (
              <option key={w} value={w}>
                {WD[w]}
              </option>
            ))}
          </select>
          {onSyncDayToCalendar && (
            <button
              type="button"
              onClick={() => {
                haptic('light');
                onSyncDayToCalendar(M, di);
              }}
              aria-label="Actualizar solo este día en el calendario"
              title="Actualizar solo esta sesión en los días pendientes del calendario sin tocar el resto del mes"
              className="min-h-[38px] px-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] text-xs font-medium text-[var(--tx)] hover:border-[var(--ac2)]/50 inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[var(--ac2)]" />
              <span className="hidden sm:inline">Sincronizar</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onCopyDay(di)}
            aria-label="Copiar día"
            title="Copiar día para pegarlo en otro mes"
            className="min-h-[38px] px-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] text-xs font-medium text-[var(--tx)] hover:border-[var(--ac2)]/50 inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Copy className="w-3.5 h-3.5 text-[var(--ac2)]" />
            <span className="hidden sm:inline">Copiar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              haptic('light');
              onDeleteDay(di);
            }}
            aria-label="Eliminar día"
            className="p-2 text-[var(--danger)] cursor-pointer shrink-0"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        <input
          type="text"
          className="tf-input w-full px-3 py-2 text-xs"
          placeholder="Nota del día (movilidad, descansos…)"
          value={d.note || ''}
          onChange={(e) =>
            updateMonth((m) => {
              m.d[di].note = e.target.value;
              return m;
            })
          }
        />

        {/* Reorderable Blocks */}
        <Reorder.Group
          axis="y"
          values={blockKeys}
          onReorder={(nextKeys) => onReorderBlocks(di, nextKeys)}
          as="div"
          className="space-y-2.5"
        >
          {d.b.map((b, bi) => {
            const blockKey = blockKeys[bi] || `${dayKey}:${bi}`;
            return (
              <PlanBlockItem
                key={blockKey}
                blockKey={blockKey}
                b={b}
                bi={bi}
                di={di}
                blocksCount={d.b.length}
                M={M}
                S={S}
                videoDrafts={videoDrafts}
                setVideoDrafts={setVideoDrafts}
                onUpdateState={onUpdateState}
                updateMonth={updateMonth}
                onDeleteBlock={onDeleteBlock}
                onCopyBlock={onCopyBlock}
                onImageUpload={onImageUpload}
                onStartCircuitIntervals={onStartCircuitIntervals}
                onDeleteAnnex={onDeleteAnnex}
              />
            );
          })}
        </Reorder.Group>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() =>
              updateMonth((m) => {
                m.d[di].b.push(['Bloque', []] as Block);
                return m;
              })
            }
            className="min-h-[38px] px-3.5 rounded-xl border border-dashed border-[var(--line)] text-xs text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
          >
            + Bloque
          </button>
          <button
            type="button"
            onClick={() =>
              updateMonth((m) => {
                m.d[di].b.push([
                  'Circuito',
                  [],
                  { c: 1, r: 3, rest: '90s', iv: true, iw: 40, it: 10, ip: 10 },
                ] as Block);
                return m;
              })
            }
            className="min-h-[38px] px-3.5 rounded-xl border border-dashed border-[var(--line)] text-xs text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
          >
            + Circuito
          </button>
          {copiedBlock && (
            <button
              type="button"
              onClick={() => onPasteBlockIntoDay(di)}
              className="min-h-[38px] px-3.5 rounded-xl border border-[var(--ac2)]/40 bg-[var(--ac)]/15 text-xs font-semibold text-[var(--ac2)] hover:bg-[var(--ac)]/25 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Pegar «{copiedBlock.block[0] || 'Bloque'}»</span>
            </button>
          )}
        </div>
      </div>
    </Reorder.Item>
  );
}

interface PlanBlockItemProps {
  blockKey: string;
  b: Block;
  bi: number;
  di: number;
  blocksCount: number;
  M: MonthPlan;
  S: AppState;
  videoDrafts: Record<string, string>;
  setVideoDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  updateMonth: (fn: (m: MonthPlan) => MonthPlan) => void;
  onDeleteBlock: (di: number, bi: number) => void;
  onCopyBlock: (di: number, bi: number) => void;
  onImageUpload: (di: number, bi: number, xi: number, file: File) => void;
  onStartCircuitIntervals: (target: CircuitIntervalTarget) => void;
  onDeleteAnnex?: (annexId: string) => void;
}

interface PlanExerciseItemProps {
  exKey: string;
  x: PlanExercise;
  xi: number;
  bi: number;
  di: number;
  isCirc: boolean;
  M: MonthPlan;
  S: AppState;
  videoDraft: string;
  onChangeVideoDraft: (val: string) => void;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  updateMonth: (fn: (m: MonthPlan) => MonthPlan) => void;
  onDeleteExercise: (xi: number) => void;
  onImageUpload: (di: number, bi: number, xi: number, file: File) => void;
  onDeleteAnnex?: (annexId: string) => void;
}

function PlanExerciseItem({
  exKey,
  x,
  xi,
  bi,
  di,
  isCirc,
  M,
  S,
  videoDraft,
  onChangeVideoDraft,
  onUpdateState,
  updateMonth,
  onDeleteExercise,
  onImageUpload,
  onDeleteAnnex,
}: PlanExerciseItemProps) {
  const dragControls = useDragControls();
  const exAnnexes = S.annex.filter(
    (a) => a.m === M.id && nz(a.name) === nz(x.n)
  );

  const updateEx = (patch: Partial<PlanExercise>) => {
    updateMonth((m) => {
      Object.assign(m.d[di].b[bi][1][xi], patch);
      return m;
    });
  };

  return (
    <Reorder.Item
      value={exKey}
      dragListener={false}
      dragControls={dragControls}
      as="div"
      layout="position"
      whileDrag={{
        scale: 1.015,
        boxShadow: '0 12px 28px -8px rgba(0, 0, 0, 0.45)',
        zIndex: 40,
      }}
      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
      className="rounded-xl border border-[var(--line)]/50 bg-[var(--surface)] p-2.5 sm:p-3 space-y-2 relative"
    >
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            haptic('light');
            dragControls.start(e);
          }}
          aria-label="Deslizar ejercicio para cambiar de lugar"
          title="Mantén y desliza para reordenar ejercicio"
          className="p-1.5 -ml-1 rounded-lg text-[var(--mut)] hover:text-[var(--ac2)] hover:bg-[var(--surface-2)] touch-none select-none cursor-grab active:cursor-grabbing shrink-0"
        >
          <GripVertical className="w-4 h-4" />
        </button>
        <input
          type="text"
          className="tf-input flex-1 min-w-0 px-3 py-2 text-sm font-semibold"
          value={x.n}
          onChange={(e) => {
            const oldName = nz(x.n);
            const nextName = e.target.value;
            onUpdateState((prev) => {
              const list = [...(prev.plans[prev.user] || [])];
              const mCopy = structuredClone(list[prev.pm]);
              mCopy.d[di].b[bi][1][xi].n = nextName;
              list[prev.pm] = mCopy;
              const nextAnnex = prev.annex.map((a) =>
                a.m === M.id && nz(a.name) === oldName
                  ? { ...a, name: nextName }
                  : a
              );
              return {
                ...prev,
                plans: { ...prev.plans, [prev.user]: list },
                annex: nextAnnex,
              };
            });
          }}
        />
        <button
          type="button"
          onClick={() => onDeleteExercise(xi)}
          aria-label="Eliminar ejercicio"
          className="p-2 text-[var(--danger)] cursor-pointer shrink-0"
        >
          ✕
        </button>
      </div>

      <div
        className={`grid gap-2 ${
          isCirc ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
        }`}
      >
        {!isCirc && (
          <label className="text-[11px] text-[var(--mut)]">
            Series
            <input
              type="text"
              className="tf-input w-full mt-1 px-2 py-2 text-center text-sm tabular-nums"
              value={x.s ?? ''}
              onChange={(e) => updateEx({ s: e.target.value })}
            />
          </label>
        )}
        <label className="text-[11px] text-[var(--mut)]">
          {isCirc
            ? x.mt === 'time'
              ? 'Tiempo'
              : 'Reps'
            : x.mt === 'time'
            ? 'Tiempo (mm:ss)'
            : 'Reps'}
          <input
            type="text"
            className="tf-input w-full mt-1 px-2 py-2 text-center text-sm tabular-nums"
            value={x.r ?? ''}
            onChange={(e) => updateEx({ r: e.target.value })}
          />
        </label>
        <label className="text-[11px] text-[var(--mut)]">
          {x.bw ? 'Lastre (+kg)' : 'Kg'}
          <input
            type="text"
            className="tf-input w-full mt-1 px-2 py-2 text-center text-sm tabular-nums"
            value={x.kg ?? ''}
            onChange={(e) => updateEx({ kg: e.target.value })}
          />
        </label>
        {!isCirc && (
          <label className="text-[11px] text-[var(--mut)]">
            Desc.
            <input
              type="text"
              className="tf-input w-full mt-1 px-2 py-2 text-center text-sm tabular-nums"
              value={x.rest ?? ''}
              onChange={(e) => updateEx({ rest: e.target.value })}
            />
          </label>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => updateEx({ mt: '' })}
          className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border cursor-pointer ${
            x.mt !== 'time'
              ? 'bg-[var(--ac)] border-[var(--ac)] text-white'
              : 'bg-[var(--surface-2)] border-[var(--line)]'
          }`}
        >
          Reps
        </button>
        <button
          type="button"
          onClick={() => updateEx({ mt: 'time' })}
          className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border cursor-pointer ${
            x.mt === 'time'
              ? 'bg-[var(--ac)] border-[var(--ac)] text-white'
              : 'bg-[var(--surface-2)] border-[var(--line)]'
          }`}
        >
          Tiempo
        </button>
        <button
          type="button"
          onClick={() => updateEx({ bw: x.bw ? '' : '1' })}
          className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border cursor-pointer ${
            x.bw
              ? 'bg-[var(--ac)] border-[var(--ac)] text-white'
              : 'bg-[var(--surface-2)] border-[var(--line)]'
          }`}
        >
          {x.bw ? '✓ ' : ''}Usar mi peso corporal
        </button>
      </div>

      <input
        type="text"
        className="tf-input w-full px-3 py-2 text-xs"
        placeholder="Comentarios y observaciones del ejercicio"
        value={x.o || ''}
        onChange={(e) => updateEx({ o: e.target.value })}
      />

      {/* Annexes Section */}
      <div className="pt-1 space-y-2">
        <span className="block text-[11px] text-[var(--mut)]">
          Anexo de {M.n}
        </span>
        {exAnnexes.map((a) => (
          <div key={a.id} className="flex items-center gap-2">
            {a.kind === 'img' ? (
              <img
                src={a.src}
                alt={a.name}
                className="h-14 rounded-lg border border-[var(--line)]"
              />
            ) : (
              <a
                href={a.src}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-w-0 text-xs text-[var(--ac2)] break-all hover:underline"
              >
                ▶ {a.src}
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                if (onDeleteAnnex) {
                  onDeleteAnnex(a.id);
                } else {
                  onUpdateState((prev) => ({
                    ...prev,
                    annex: prev.annex.filter((it) => it.id !== a.id),
                  }));
                }
              }}
              className="p-1.5 text-[var(--danger)] cursor-pointer"
            >
              ✕
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <input
            type="url"
            className="tf-input flex-1 px-3 py-1.5 text-xs"
            placeholder="Link de video (YouTube, Instagram…)"
            value={videoDraft}
            onChange={(e) => onChangeVideoDraft(e.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              const url = videoDraft.trim();
              if (!/^https?:\/\//.test(url)) return;
              onUpdateState((prev) => ({
                ...prev,
                annex: [
                  ...prev.annex,
                  { id: uid(), name: x.n, kind: 'vid', src: url, m: M.id },
                ],
              }));
              onChangeVideoDraft('');
            }}
            className="tf-btn-pri px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
          >
            Agregar
          </button>
        </div>
        <label className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] text-xs font-medium cursor-pointer">
          Subir imagen
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImageUpload(di, bi, xi, f);
            }}
          />
        </label>
      </div>
    </Reorder.Item>
  );
}

function PlanBlockItem({
  blockKey,
  b,
  bi,
  di,
  blocksCount,
  M,
  S,
  videoDrafts,
  setVideoDrafts,
  onUpdateState,
  updateMonth,
  onDeleteBlock,
  onCopyBlock,
  onImageUpload,
  onStartCircuitIntervals,
  onDeleteAnnex,
}: PlanBlockItemProps) {
  const dragControls = useDragControls();
  const exKeysRef = useRef<string[]>([]);
  const isCirc = !!(b[2] && b[2].c);
  const d = M.d[di];

  const getExKeys = (count: number): string[] => {
    const prev = exKeysRef.current;
    if (prev.length === count) return prev;
    const next = prev.slice(0, count);
    while (next.length < count) {
      next.push(`ex_${uid()}_${next.length}`);
    }
    exKeysRef.current = next;
    return next;
  };

  const exKeys = getExKeys(b[1].length);

  const handleReorderExercises = (nextKeys: string[]) => {
    const prevKeys = getExKeys(b[1].length);
    const indexByKey = new Map(prevKeys.map((k, idx) => [k, idx]));
    exKeysRef.current = nextKeys;
    updateMonth((m) => {
      const cur = m.d[di]?.b[bi]?.[1] || [];
      const reordered = nextKeys
        .map((k) => {
          const oldIdx = indexByKey.get(k);
          return oldIdx !== undefined ? cur[oldIdx] : undefined;
        })
        .filter((ex): ex is PlanExercise => Boolean(ex));
      if (reordered.length === cur.length) {
        m.d[di].b[bi][1] = reordered;
      }
      return m;
    });
  };

  const handleDeleteExercise = (xi: number) => {
    const cur = [...exKeysRef.current];
    cur.splice(xi, 1);
    exKeysRef.current = cur;
    updateMonth((m) => {
      m.d[di].b[bi][1].splice(xi, 1);
      return m;
    });
  };

  return (
    <Reorder.Item
      value={blockKey}
      dragListener={false}
      dragControls={dragControls}
      as="div"
      layout="position"
      whileDrag={{
        scale: 1.015,
        boxShadow: '0 14px 34px -10px rgba(0, 0, 0, 0.48)',
        zIndex: 30,
      }}
      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
      className={`rounded-xl border p-3 space-y-2.5 relative ${
        isCirc
          ? 'border-[var(--ac)]/35 bg-[var(--surface-2)]/85'
          : 'border-[var(--line)]/70 bg-[var(--surface)]'
      }`}
    >
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
        <button
          type="button"
          onPointerDown={(e) => {
            haptic('light');
            dragControls.start(e);
          }}
          aria-label="Deslizar bloque para cambiar de lugar"
          title="Mantén y desliza para mover bloque"
          className="p-1.5 -ml-1 rounded-lg text-[var(--mut)] hover:text-[var(--ac2)] hover:bg-[var(--surface-2)] touch-none select-none cursor-grab active:cursor-grabbing shrink-0"
        >
          <GripVertical className="w-4 h-4" />
        </button>
        <input
          type="text"
          className="tf-input flex-1 min-w-0 w-full px-3 py-1.5 text-sm font-semibold text-[var(--ac2)]"
          value={b[0]}
          onChange={(e) =>
            updateMonth((m) => {
              m.d[di].b[bi][0] = e.target.value;
              return m;
            })
          }
        />
        <button
          type="button"
          onClick={() => {
            haptic('light');
            updateMonth((m) => {
              const blk = m.d[di].b[bi];
              if (blk[2] && blk[2].c) blk[2].c = 0;
              else {
                blk[2] = {
                  r: 3,
                  rest: '90s',
                  iw: 40,
                  it: 10,
                  ip: 10,
                  ...(blk[2] || {}),
                  c: 1,
                  iv: true,
                };
              }
              return m;
            });
          }}
          className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
            isCirc
              ? 'bg-[var(--ac)] border-[var(--ac)] text-white'
              : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--tx)]'
          }`}
        >
          Circuito
        </button>
        <button
          type="button"
          onClick={() => onCopyBlock(di, bi)}
          aria-label="Copiar bloque"
          title="Copiar bloque para pegar en otro día o mes"
          className="min-h-[34px] px-2 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] text-[var(--mut)] hover:text-[var(--ac2)] hover:border-[var(--ac2)]/40 cursor-pointer shrink-0 inline-flex items-center justify-center"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        {!b[1].length && blocksCount > 1 && (
          <button
            type="button"
            onClick={() => onDeleteBlock(di, bi)}
            aria-label="Eliminar bloque vacío"
            className="p-1.5 text-[var(--danger)] cursor-pointer shrink-0"
          >
            ✕
          </button>
        )}
      </div>

      {isCirc && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs text-[var(--mut)] flex items-center gap-1.5">
              Rondas
              <input
                type="text"
                inputMode="numeric"
                className="tf-input w-16 px-2 py-1 text-center text-sm"
                value={b[2]?.r ?? 3}
                onChange={(e) =>
                  updateMonth((m) => {
                    const cfg = (m.d[di].b[bi][2] = m.d[di].b[bi][2] || {
                      c: 1,
                      r: 3,
                      rest: '90s',
                    });
                    cfg.r = e.target.value;
                    return m;
                  })
                }
              />
            </label>
            <label className="text-xs text-[var(--mut)] flex items-center gap-1.5">
              Desc. entre rondas
              <input
                type="text"
                className="tf-input w-24 px-2 py-1 text-center text-sm"
                value={b[2]?.rest ?? ''}
                onChange={(e) =>
                  updateMonth((m) => {
                    const cfg = (m.d[di].b[bi][2] = m.d[di].b[bi][2] || {
                      c: 1,
                      r: 3,
                      rest: '90s',
                    });
                    cfg.rest = e.target.value;
                    return m;
                  })
                }
              />
            </label>
            <span className="min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold bg-[var(--ac)]/20 border border-[var(--ac2)]/35 text-[var(--ac2)] inline-flex items-center gap-1.5">
              <Timer className="w-3.5 h-3.5" />
              <span>Vinculado automáticamente a intervalos</span>
            </span>
          </div>

          <div className="rounded-xl border border-[var(--ac)]/25 bg-[var(--surface)]/70 p-2.5 space-y-2">
            <div className="grid grid-cols-3 gap-2 min-w-0">
              <label className="text-[11px] text-[var(--mut)] min-w-0">
                Prep (s)
                <input
                  type="number"
                  min={0}
                  max={120}
                  inputMode="numeric"
                  className="tf-input w-full min-w-0 mt-1 px-2 py-1 text-center text-xs font-semibold tabular-nums"
                  value={b[2]?.ip ?? 10}
                  onChange={(e) =>
                    updateMonth((m) => {
                      const cfg = (m.d[di].b[bi][2] = m.d[di].b[bi][2] || {
                        c: 1,
                        r: 3,
                        rest: '90s',
                        iv: true,
                      });
                      cfg.iv = true;
                      cfg.ip = Math.max(0, Math.min(120, parseInt(e.target.value) || 0));
                      return m;
                    })
                  }
                />
              </label>
              <label className="text-[11px] text-[var(--mut)] min-w-0">
                Estación (s)
                <input
                  type="number"
                  min={5}
                  max={3600}
                  inputMode="numeric"
                  className="tf-input w-full min-w-0 mt-1 px-2 py-1 text-center text-xs font-semibold tabular-nums"
                  value={b[2]?.iw ?? 40}
                  onChange={(e) =>
                    updateMonth((m) => {
                      const cfg = (m.d[di].b[bi][2] = m.d[di].b[bi][2] || {
                        c: 1,
                        r: 3,
                        rest: '90s',
                        iv: true,
                      });
                      cfg.iv = true;
                      cfg.iw = Math.max(5, Math.min(3600, parseInt(e.target.value) || 5));
                      return m;
                    })
                  }
                />
              </label>
              <label className="text-[11px] text-[var(--mut)] min-w-0">
                Cambio (s)
                <input
                  type="number"
                  min={0}
                  max={300}
                  inputMode="numeric"
                  className="tf-input w-full min-w-0 mt-1 px-2 py-1 text-center text-xs font-semibold tabular-nums"
                  value={b[2]?.it ?? 10}
                  onChange={(e) =>
                    updateMonth((m) => {
                      const cfg = (m.d[di].b[bi][2] = m.d[di].b[bi][2] || {
                        c: 1,
                        r: 3,
                        rest: '90s',
                        iv: true,
                      });
                      cfg.iv = true;
                      cfg.it = Math.max(0, Math.min(300, parseInt(e.target.value) || 0));
                      return m;
                    })
                  }
                />
              </label>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-[var(--mut)]">
                Ejercicios «por tiempo» usan su duración propia en Intervalos.
              </span>
              {b[1].length > 0 && d && (
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    haptic('medium');
                    const cfg = b[2];
                    onStartCircuitIntervals({
                      id: `plan:${M.id || 'm'}:${di}:${bi}`,
                      title: `${M.n} · ${d.n} · ${b[0]}`,
                      rounds: Math.max(1, parseInt(String(cfg?.r)) || 3),
                      roundRestSec: pRest(cfg?.rest),
                      workSec: cfg?.iw && cfg.iw > 0 ? cfg.iw : 40,
                      transSec: cfg?.it !== undefined ? cfg.it : 10,
                      prepSec: cfg?.ip !== undefined ? cfg.ip : 10,
                      exercises: b[1].map((ex) => ({
                        name: ex.n,
                        workSec: ex.mt === 'time' ? secs(ex.r) || undefined : undefined,
                      })),
                    });
                  }}
                  className="tf-btn-pri px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Play className="w-3 h-3" /> Probar
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] text-[var(--mut)]">
            Estaciones: los ejercicios de este bloque se hacen seguidos, una ronda tras otra.
          </p>
        </div>
      )}

      {/* Reorderable Exercises in Block */}
      <Reorder.Group
        axis="y"
        values={exKeys}
        onReorder={handleReorderExercises}
        as="div"
        className="space-y-2"
      >
        {b[1].map((x, xi) => {
          const exKey = exKeys[xi] || `${blockKey}:ex:${xi}`;
          return (
            <PlanExerciseItem
              key={exKey}
              exKey={exKey}
              x={x}
              xi={xi}
              bi={bi}
              di={di}
              isCirc={isCirc}
              M={M}
              S={S}
              videoDraft={videoDrafts[exKey] || ''}
              onChangeVideoDraft={(val) =>
                setVideoDrafts((prev) => ({ ...prev, [exKey]: val }))
              }
              onUpdateState={onUpdateState}
              updateMonth={updateMonth}
              onDeleteExercise={handleDeleteExercise}
              onImageUpload={onImageUpload}
              onDeleteAnnex={onDeleteAnnex}
            />
          );
        })}
      </Reorder.Group>

      <button
        type="button"
        onClick={() => {
          haptic('light');
          updateMonth((m) => {
            m.d[di].b[bi][1].push({
              n: 'Nuevo ejercicio',
              s: 3,
              r: 8,
              kg: '',
              rest: '2min',
              o: '',
              l: '',
            });
            return m;
          });
        }}
        className="w-full min-h-[40px] rounded-xl border border-dashed border-[var(--line)] text-xs text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
      >
        + Ejercicio
      </button>
    </Reorder.Item>
  );
}

export function PlanView({
  S,
  onUpdateState,
  onOpenImport,
  onApplyPlan,
  onStartCircuitIntervals,
  onUploadAnnexImage,
  onDeleteMonth,
  onDeleteAnnex,
  onBulkUpdateWeights,
  onSyncDayToCalendar,
}: PlanViewProps) {
  const [applyDate, setApplyDate] = useState(() => iso(mon(pd(S.anchor))));
  const [applyWeeks, setApplyWeeks] = useState(4);
  const [singleDayIdx, setSingleDayIdx] = useState(0);
  const [singleDayDate, setSingleDayDate] = useState(() => todayStr());
  const [videoDrafts, setVideoDrafts] = useState<Record<string, string>>({});
  const [zoomedSrc, setZoomedSrc] = useState<string | null>(null);
  const [confirmDeleteMonth, setConfirmDeleteMonth] = useState(false);
  const [copiedDay, setCopiedDay] = useState<CopiedDayClip | null>(null);
  const [copiedBlock, setCopiedBlock] = useState<CopiedBlockClip | null>(null);
  const [weightEditorOpen, setWeightEditorOpen] = useState(false);
  const [weightScope, setWeightScope] = useState<'month' | 'all'>('month');
  const [weightDrafts, setWeightDrafts] = useState<Record<string, string>>({});
  const [weightSyncCalendar, setWeightSyncCalendar] = useState(true);
  const [weightFilter, setWeightFilter] = useState('');
  const [previewAsAthlete, setPreviewAsAthlete] = useState(false);
  const [moveFeedback, setMoveFeedback] = useState('');

  const blockKeysRef = useRef<Record<string, string[]>>({});
  const dayKeysRef = useRef<Record<string, string[]>>({});
  const dayCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const moveFeedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (moveFeedbackTimerRef.current) window.clearTimeout(moveFeedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setConfirmDeleteMonth(false);
    setWeightDrafts({});
    setMoveFeedback('');
  }, [S.pm, S.user]);

  const showMoveFeedback = (msg: string) => {
    setMoveFeedback(msg);
    if (moveFeedbackTimerRef.current) window.clearTimeout(moveFeedbackTimerRef.current);
    moveFeedbackTimerRef.current = window.setTimeout(() => setMoveFeedback(''), 2800);
  };

  const pl = S.plans[S.user] || [];
  const M: MonthPlan | undefined = pl[S.pm] || pl[0];
  const isAthlete = S.role === 'atleta';
  const showAthleteView = isAthlete || previewAsAthlete;

  const updateMonth = (fn: (m: MonthPlan) => MonthPlan) => {
    onUpdateState((prev) => {
      const list = [...(prev.plans[prev.user] || [])];
      const idx = list[prev.pm] ? prev.pm : 0;
      if (!list[idx]) return prev;
      list[idx] = fn(structuredClone(list[idx]));
      return { ...prev, plans: { ...prev.plans, [prev.user]: list } };
    });
  };

  const getMonthKey = (user: string, monthId: string) => `${user}:${monthId}`;

  const getDayKeys = (user: string, monthId: string, count: number): string[] => {
    const mk = getMonthKey(user, monthId);
    const prev = dayKeysRef.current[mk] || [];
    if (prev.length === count) return prev;
    const next = prev.slice(0, count);
    while (next.length < count) {
      next.push(`day_${uid()}_${next.length}`);
    }
    dayKeysRef.current[mk] = next;
    return next;
  };

  const getDayKey = (user: string, monthId: string, di: number) => {
    const keys = dayKeysRef.current[getMonthKey(user, monthId)];
    const stable = keys?.[di] ?? `day_${di}`;
    return `${user}:${monthId}:${stable}`;
  };

  const getBlockKeys = (dayKey: string, count: number): string[] => {
    const prev = blockKeysRef.current[dayKey] || [];
    if (prev.length === count) return prev;
    const next = prev.slice(0, count);
    while (next.length < count) {
      next.push(`blk_${uid()}_${next.length}`);
    }
    blockKeysRef.current[dayKey] = next;
    return next;
  };

  const clearMonthBlockKeys = (user: string, monthId: string) => {
    const prefix = `${user}:${monthId}:`;
    Object.keys(blockKeysRef.current).forEach((k) => {
      if (k.startsWith(prefix)) delete blockKeysRef.current[k];
    });
    delete dayKeysRef.current[getMonthKey(user, monthId)];
  };

  const renderAnnexesReadonly = (monthId: string, exName: string) => {
    const items = S.annex.filter(
      (a) => a.m && a.m === monthId && nz(a.name) === nz(exName)
    );
    if (!items.length) return null;
    return (
      <div className="flex flex-wrap gap-2 mt-1.5">
        {items.map((a) =>
          a.kind === 'img' ? (
            <img
              key={a.id}
              src={a.src}
              alt={exName}
              onClick={() => setZoomedSrc(a.src)}
              className="h-20 rounded-lg cursor-zoom-in border border-[var(--line)]"
            />
          ) : (
            <a
              key={a.id}
              href={a.src}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium text-[var(--ac2)] hover:underline"
            >
              ▶ video
            </a>
          )
        )}
      </div>
    );
  };

  // Athlete Read-Only Program View (also reused as exact Coach Preview)
  if (showAthleteView) {
    const isCoachPreview = !isAthlete && previewAsAthlete;
    return (
      <div className="space-y-4">
        {isCoachPreview && (
          <div className="rounded-2xl border border-[var(--ac2)]/45 bg-[var(--ac)]/15 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-[var(--ac)]/25 text-[var(--ac2)] flex items-center justify-center shrink-0">
                <Eye className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <b className="block text-xs font-bold text-[var(--tx)] truncate">
                  Vista previa como entrenado · {S.user}
                </b>
                <span className="block text-[11px] text-[var(--mut)] leading-tight">
                  Así ve tu entrenado este plan (solo lectura).
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                haptic('light');
                setPreviewAsAthlete(false);
              }}
              className="tf-tap tf-btn-pri min-h-[36px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Editar</span>
            </button>
          </div>
        )}

        <div className="flex gap-2 overflow-x-auto no-scrollbar pt-1">
          {pl.map((m, i) => (
            <button
              key={m.id || i}
              type="button"
              onClick={() => {
                haptic('light');
                onUpdateState((prev) => ({ ...prev, pm: i }));
              }}
              className={`min-h-[42px] px-4 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 border cursor-pointer ${
                m === M
                  ? 'bg-[var(--ac)] border-[var(--ac)] text-white'
                  : 'bg-[var(--surface)] border-[var(--line)] text-[var(--tx)]'
              }`}
            >
              {m.n}
            </button>
          ))}
        </div>

        {!M ? (
          <div className="tf-card p-5">
            <p className="text-sm text-[var(--mut)]">
              {isCoachPreview
                ? 'Este entrenado aún no tiene meses cargados en su plan.'
                : 'Aún no tienes un programa asignado. Puedes importar una rutina o vincularte con tu entrenador en Perfil → Cuenta.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="tf-card p-4">
              <b className="text-base">{M.n}</b>{' '}
              {M.f && <span className="text-sm text-[var(--mut)]">· {M.f}</span>}
            </div>

            {M.d.map((d, di) => (
              <div key={di} className="tf-card p-4 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <b className="text-base">
                    {d.n}
                    {d.t ? ` · ${d.t}` : ''}
                  </b>
                  <span className="text-xs text-[var(--mut)]">{WD[d.wd]}</span>
                </div>
                {d.note && (
                  <p className="text-xs text-[var(--mut)] leading-relaxed" data-selectable="true">
                    {d.note}
                  </p>
                )}
                {d.b
                  .filter((b) => b[1].length > 0)
                  .map((b, bi) => {
                    const isCirc = !!(b[2] && b[2].c);
                    const cfg = b[2];
                    return (
                      <div key={bi} className="space-y-2 pt-2 border-t border-[var(--line)]/60">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-[var(--ac2)]">
                            {b[0]}
                            {isCirc && (
                              <span className="font-normal text-[var(--mut)]">
                                {' '}
                                · Circuito · {cfg?.r || 3} rondas
                                {cfg?.rest ? ` · desc ${cfg.rest}` : ''}
                              </span>
                            )}
                          </div>
                          {isCirc && b[1].length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                unlockAudio();
                                haptic('medium');
                                onStartCircuitIntervals({
                                  id: `plan:${M.id || 'm'}:${di}:${bi}`,
                                  title: `${M.n} · ${d.n} · ${b[0]}`,
                                  rounds: Math.max(1, parseInt(String(cfg?.r)) || 3),
                                  roundRestSec: pRest(cfg?.rest),
                                  workSec: cfg?.iw && cfg.iw > 0 ? cfg.iw : 40,
                                  transSec: cfg?.it !== undefined ? cfg.it : 10,
                                  prepSec: cfg?.ip !== undefined ? cfg.ip : 10,
                                  exercises: b[1].map((ex) => ({
                                    name: ex.n,
                                    workSec: ex.mt === 'time' ? secs(ex.r) || undefined : undefined,
                                  })),
                                });
                              }}
                              className="tf-tap tf-btn-pri min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Timer className="w-3 h-3" />
                              <span>Iniciar en Intervalos</span>
                            </button>
                          )}
                        </div>
                        <div className="divide-y divide-[var(--line)]/40">
                          {b[1].map((x, xi) => (
                            <div key={xi} className="py-2 space-y-1">
                              <div className="text-sm">
                                <b className="font-semibold">{x.n}</b>{' '}
                                <span className="text-xs text-[var(--mut)] tabular-nums">
                                  {isCirc ? x.r : `${x.s} × ${x.r}`}
                                  {x.kg ? ` · ${x.kg}kg` : ''}
                                  {!isCirc && x.rest ? ` · desc ${x.rest}` : ''}
                                  {x.bw ? ' · peso corporal' : ''}
                                  {x.mt === 'time' ? ' · por tiempo' : ''}
                                </span>
                              </div>
                              {x.o && (
                                <p className="text-xs text-[var(--mut)]" data-selectable="true">
                                  {x.o}
                                </p>
                              )}
                              {x.l && (
                                <a
                                  href={x.l}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-block text-xs font-medium text-[var(--ac2)] hover:underline"
                                >
                                  ▶ video
                                </a>
                              )}
                              {renderAnnexesReadonly(M.id, x.n)}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
              </div>
            ))}
          </div>
        )}

        {!isCoachPreview && (
          <button
            type="button"
            onClick={() => {
              haptic('light');
              onOpenImport();
            }}
            className="tf-card w-full p-4 flex items-center gap-3 text-left hover:border-[var(--ac2)]/50 cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl bg-[var(--ac)]/20 text-[var(--ac2)] flex items-center justify-center shrink-0">
              <Upload className="w-5 h-5" />
            </span>
            <span className="flex-1 min-w-0">
              <b className="block text-sm">Importar Rutina (PDF / Word)</b>
              <span className="block text-xs text-[var(--mut)]">
                Sube un archivo y la app arma la rutina
              </span>
            </span>
            <ChevronRight className="w-5 h-5 text-[var(--mut)] shrink-0" />
          </button>
        )}

        {zoomedSrc && (
          <div
            onClick={() => setZoomedSrc(null)}
            className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4 cursor-zoom-out"
          >
            <img src={zoomedSrc} alt="Vista ampliada" className="max-w-full max-h-full rounded-2xl" />
          </div>
        )}
      </div>
    );
  }

  // Coach Plan Editor View
  const handleImageUpload = (
    di: number,
    bi: number,
    xi: number,
    file: File
  ) => {
    if (!M) return;
    const x = M.d[di]?.b[bi]?.[1][xi];
    if (!x) return;
    const exName = x.n;
    const monthId = M.id;
    const annexId = uid();
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, 800 / Math.max(im.width, im.height));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(im.width * k));
        cv.height = Math.max(1, Math.round(im.height * k));
        cv.getContext('2d')?.drawImage(im, 0, 0, cv.width, cv.height);
        const dataUrl = cv.toDataURL('image/jpeg', 0.72);
        const persist = async () => {
          let finalSrc = dataUrl;
          if (onUploadAnnexImage) {
            const blob = await new Promise<Blob | null>((resolve) =>
              cv.toBlob((b) => resolve(b), 'image/jpeg', 0.72)
            );
            if (blob) {
              finalSrc = await onUploadAnnexImage(monthId, annexId, blob, dataUrl);
            }
          }
          onUpdateState((prev) => ({
            ...prev,
            annex: [
              ...prev.annex,
              { id: annexId, name: exName, kind: 'img', src: finalSrc, m: monthId },
            ],
          }));
        };
        void persist();
      };
      im.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleReorderBlocks = (di: number, nextKeys: string[]) => {
    if (!M) return;
    const day = M.d[di];
    if (!day) return;
    const dayKey = getDayKey(S.user, M.id, di);
    const prevKeys = getBlockKeys(dayKey, day.b.length);
    const indexByKey = new Map(prevKeys.map((k, idx) => [k, idx]));
    blockKeysRef.current[dayKey] = nextKeys;
    updateMonth((m) => {
      const currentBlocks = m.d[di]?.b || [];
      const reordered = nextKeys
        .map((k) => {
          const oldIdx = indexByKey.get(k);
          return oldIdx !== undefined ? currentBlocks[oldIdx] : undefined;
        })
        .filter((blk): blk is Block => Boolean(blk));
      if (reordered.length === currentBlocks.length) {
        m.d[di].b = reordered;
      }
      return m;
    });
  };

  const handleDeleteBlock = (di: number, bi: number) => {
    if (!M) return;
    const dayKey = getDayKey(S.user, M.id, di);
    const cur = [...(blockKeysRef.current[dayKey] || [])];
    cur.splice(bi, 1);
    blockKeysRef.current[dayKey] = cur;
    updateMonth((m) => {
      m.d[di].b.splice(bi, 1);
      return m;
    });
  };

  const handleReorderDays = (nextDayKeys: string[]) => {
    if (!M) return;
    const mk = getMonthKey(S.user, M.id);
    const prevKeys = getDayKeys(S.user, M.id, M.d.length);
    const indexByKey = new Map(prevKeys.map((k, idx) => [k, idx]));
    dayKeysRef.current[mk] = nextDayKeys;
    updateMonth((m) => {
      const reordered = nextDayKeys
        .map((k) => {
          const oldIdx = indexByKey.get(k);
          return oldIdx !== undefined ? m.d[oldIdx] : undefined;
        })
        .filter((dayItem): dayItem is DayPlan => Boolean(dayItem));
      if (reordered.length === m.d.length) {
        m.d = reordered;
      }
      return m;
    });
  };

  const handleMoveDayToWeekday = (fromIdx: number, targetWd: number) => {
    if (!M) return;
    const sourceDay = M.d[fromIdx];
    if (!sourceDay || sourceDay.wd === targetWd) return;
    const sourceWd = sourceDay.wd;
    const swapIdx = M.d.findIndex((x, idx) => idx !== fromIdx && x.wd === targetWd);
    const mk = getMonthKey(S.user, M.id);
    const prevKeys = getDayKeys(S.user, M.id, M.d.length);

    // Prepare updated days paired with their stable keys so blocks/exercises follow their routine cleanly
    const pairs = M.d.map((dayItem, idx) => {
      let nextWd = dayItem.wd;
      if (idx === fromIdx) nextWd = targetWd;
      else if (swapIdx >= 0 && idx === swapIdx) nextWd = sourceWd;
      return {
        key: prevKeys[idx] || `day_${uid()}_${idx}`,
        wd: nextWd,
        origIdx: idx,
      };
    });

    pairs.sort((a, b) => {
      const wa = WEEK_ORDER_INDEX[a.wd] ?? 99;
      const wb = WEEK_ORDER_INDEX[b.wd] ?? 99;
      return wa - wb || a.origIdx - b.origIdx;
    });

    dayKeysRef.current[mk] = pairs.map((p) => p.key);
    updateMonth((m) => {
      const nextDays = pairs
        .map((p) => {
          const d = m.d[p.origIdx];
          if (!d) return undefined;
          return { ...d, wd: p.wd };
        })
        .filter((item): item is DayPlan => Boolean(item));
      if (nextDays.length === m.d.length) {
        m.d = nextDays;
      }
      return m;
    });

    if (swapIdx >= 0) {
      showMoveFeedback(`Intercambiado: ${WD[sourceWd]} ↔ ${WD[targetWd]}`);
    } else {
      showMoveFeedback(`${sourceDay.n} movido a ${WD[targetWd]}`);
    }
  };

  const handleDeleteDay = (di: number) => {
    if (!M) return;
    const mk = getMonthKey(S.user, M.id);
    const dayKey = getDayKey(S.user, M.id, di);
    delete blockKeysRef.current[dayKey];
    const curKeys = [...getDayKeys(S.user, M.id, M.d.length)];
    curKeys.splice(di, 1);
    dayKeysRef.current[mk] = curKeys;
    updateMonth((m) => {
      m.d.splice(di, 1);
      return m;
    });
  };

  const handleCopyDay = (di: number) => {
    if (!M) return;
    const d = M.d[di];
    if (!d) return;
    haptic('light');
    setCopiedDay({
      fromMonthId: M.id,
      fromMonthName: M.n,
      day: structuredClone(d),
      annexes: collectAnnexesForDay(S.annex, M.id, d),
    });
    showMoveFeedback(`Copiado: ${d.n} (${WD[d.wd]})`);
  };

  const handlePasteDay = () => {
    if (!M || !copiedDay) return;
    haptic('success');
    const clonedDay = structuredClone(copiedDay.day);
    const allBlank = M.d.length > 0 && M.d.every(isDayBlankPlaceholder);
    if (allBlank) {
      clearMonthBlockKeys(S.user, M.id);
    }
    onUpdateState((prev) => {
      const list = [...(prev.plans[prev.user] || [])];
      const idx = list[prev.pm] ? prev.pm : 0;
      const target = list[idx];
      if (!target) return prev;
      const copyM = structuredClone(target);
      if (copyM.d.length > 0 && copyM.d.every(isDayBlankPlaceholder)) {
        copyM.d = [clonedDay];
      } else {
        copyM.d.push(clonedDay);
      }
      list[idx] = copyM;
      return {
        ...prev,
        plans: { ...prev.plans, [prev.user]: list },
        annex: mergeClonedAnnexes(prev.annex, copiedDay.annexes, target.id),
        msg: `✓ Día "${clonedDay.n}" pegado en ${target.n}`,
      };
    });
  };

  const handlePasteDayToWeekday = (targetWd: number) => {
    if (!M || !copiedDay) return;
    haptic('success');
    const clonedDay: DayPlan = { ...structuredClone(copiedDay.day), wd: targetWd };
    const mk = getMonthKey(S.user, M.id);
    const prevKeys = getDayKeys(S.user, M.id, M.d.length);
    const allBlank = M.d.length > 0 && M.d.every(isDayBlankPlaceholder);
    const newDayKey = `day_${uid()}`;

    if (allBlank) {
      clearMonthBlockKeys(S.user, M.id);
      dayKeysRef.current[mk] = [newDayKey];
    } else {
      const pairs = [
        ...M.d.map((dayItem, idx) => ({
          key: prevKeys[idx] || `day_${uid()}_${idx}`,
          wd: dayItem.wd,
          origIdx: idx,
        })),
        {
          key: newDayKey,
          wd: targetWd,
          origIdx: M.d.length,
        },
      ];
      pairs.sort((a, b) => {
        const wa = WEEK_ORDER_INDEX[a.wd] ?? 99;
        const wb = WEEK_ORDER_INDEX[b.wd] ?? 99;
        return wa - wb || a.origIdx - b.origIdx;
      });
      dayKeysRef.current[mk] = pairs.map((p) => p.key);
    }

    onUpdateState((prev) => {
      const list = [...(prev.plans[prev.user] || [])];
      const idx = list[prev.pm] ? prev.pm : 0;
      const target = list[idx];
      if (!target) return prev;
      const copyM = structuredClone(target);
      if (copyM.d.length > 0 && copyM.d.every(isDayBlankPlaceholder)) {
        copyM.d = [clonedDay];
      } else {
        const withIdx = [...copyM.d, clonedDay].map((dayItem, origIdx) => ({
          dayItem,
          origIdx,
        }));
        withIdx.sort((a, b) => {
          const wa = WEEK_ORDER_INDEX[a.dayItem.wd] ?? 99;
          const wb = WEEK_ORDER_INDEX[b.dayItem.wd] ?? 99;
          return wa - wb || a.origIdx - b.origIdx;
        });
        copyM.d = withIdx.map((entry) => entry.dayItem);
      }
      list[idx] = copyM;
      return {
        ...prev,
        plans: { ...prev.plans, [prev.user]: list },
        annex: mergeClonedAnnexes(prev.annex, copiedDay.annexes, target.id),
        msg: `✓ "${clonedDay.n}" pegado en ${WD[targetWd]} (${target.n})`,
      };
    });

    showMoveFeedback(`${clonedDay.n} pegado en ${WD[targetWd]}`);
  };

  const handleCopyBlock = (di: number, bi: number) => {
    if (!M) return;
    const d = M.d[di];
    const b = d?.b[bi];
    if (!d || !b) return;
    haptic('light');
    setCopiedBlock({
      fromLabel: `${M.n} · ${d.n} · ${b[0] || 'Bloque'}`,
      block: structuredClone(b),
      annexes: collectAnnexesForBlock(S.annex, M.id, b),
    });
  };

  const handlePasteBlockIntoDay = (di: number) => {
    if (!M || !copiedBlock) return;
    haptic('success');
    const clonedBlock = structuredClone(copiedBlock.block);
    onUpdateState((prev) => {
      const list = [...(prev.plans[prev.user] || [])];
      const idx = list[prev.pm] ? prev.pm : 0;
      const target = list[idx];
      if (!target || !target.d[di]) return prev;
      const copyM = structuredClone(target);
      copyM.d[di].b.push(clonedBlock);
      list[idx] = copyM;
      return {
        ...prev,
        plans: { ...prev.plans, [prev.user]: list },
        annex: mergeClonedAnnexes(prev.annex, copiedBlock.annexes, target.id),
        msg: `✓ Bloque "${clonedBlock[0] || 'Bloque'}" pegado en ${copyM.d[di].n}`,
      };
    });
  };

  const handleDuplicateCurrentMonth = () => {
    if (!M) return;
    haptic('success');
    onUpdateState((prev) => {
      const cur = prev.plans[prev.user] || [];
      const existingNames = new Set(cur.map((x) => nz(x.n)));
      let num = cur.length + 1;
      while (existingNames.has(nz(`Mes ${num}`))) {
        num += 1;
      }
      const nextName = `Mes ${num}`;
      const newId = uid();
      const copy: MonthPlan = {
        ...structuredClone(M),
        id: newId,
        n: nextName,
      };
      const monthAnnexes = prev.annex.filter((a) => a.m === M.id);
      return {
        ...prev,
        plans: { ...prev.plans, [prev.user]: [...cur, copy] },
        annex: mergeClonedAnnexes(prev.annex, monthAnnexes, newId),
        pm: cur.length,
        msg: `✓ Mes duplicado como "${nextName}"`,
      };
    });
  };

  const handleImportFromOtherMonth = (encoded: string) => {
    if (!M || !encoded) return;
    if (encoded.startsWith('month:')) {
      const sourceIdx = Number(encoded.slice(6));
      const src = pl[sourceIdx];
      if (!src) return;
      haptic('success');
      const replacingPlaceholders = M.d.length > 0 && M.d.every(isDayBlankPlaceholder);
      if (replacingPlaceholders) {
        clearMonthBlockKeys(S.user, M.id);
      }
      onUpdateState((prev) => {
        const list = [...(prev.plans[prev.user] || [])];
        const idx = list[prev.pm] ? prev.pm : 0;
        const target = list[idx];
        const source = list[sourceIdx];
        if (!target || !source) return prev;
        const copyM = structuredClone(target);
        const clonedDays = structuredClone(source.d);
        if (copyM.d.length > 0 && copyM.d.every(isDayBlankPlaceholder)) {
          copyM.d = clonedDays;
        } else {
          copyM.d.push(...clonedDays);
        }
        if (!copyM.f && source.f) {
          copyM.f = source.f;
        }
        list[idx] = copyM;
        const srcAnnexes = prev.annex.filter((a) => a.m === source.id);
        return {
          ...prev,
          plans: { ...prev.plans, [prev.user]: list },
          annex: mergeClonedAnnexes(prev.annex, srcAnnexes, target.id),
          msg: `✓ Se copiaron ${clonedDays.length} días de ${source.n} a ${target.n}`,
        };
      });
      return;
    }

    if (encoded.startsWith('day:')) {
      const parts = encoded.slice(4).split(':');
      const sourceIdx = Number(parts[0]);
      const dayIdx = Number(parts[1]);
      const srcMonth = pl[sourceIdx];
      const srcDay = srcMonth?.d[dayIdx];
      if (!srcMonth || !srcDay) return;
      haptic('success');
      const replacingPlaceholders = M.d.length > 0 && M.d.every(isDayBlankPlaceholder);
      if (replacingPlaceholders) {
        clearMonthBlockKeys(S.user, M.id);
      }
      onUpdateState((prev) => {
        const list = [...(prev.plans[prev.user] || [])];
        const idx = list[prev.pm] ? prev.pm : 0;
        const target = list[idx];
        const source = list[sourceIdx];
        const day = source?.d[dayIdx];
        if (!target || !source || !day) return prev;
        const copyM = structuredClone(target);
        const clonedDay = structuredClone(day);
        if (copyM.d.length > 0 && copyM.d.every(isDayBlankPlaceholder)) {
          copyM.d = [clonedDay];
        } else {
          copyM.d.push(clonedDay);
        }
        list[idx] = copyM;
        const dayAnnexes = collectAnnexesForDay(prev.annex, source.id, day);
        return {
          ...prev,
          plans: { ...prev.plans, [prev.user]: list },
          annex: mergeClonedAnnexes(prev.annex, dayAnnexes, target.id),
          msg: `✓ "${day.n}" copiado desde ${source.n} a ${target.n}`,
        };
      });
    }
  };

  // Orphaned annexes in current month
  const orphanedAnnexes = (() => {
    if (!M) return [];
    const seen = new Set<string>();
    M.d.forEach((d) =>
      d.b.forEach((b) =>
        b[1].forEach((x) => {
          seen.add(nz(x.n));
        })
      )
    );
    return S.annex.filter((a) => a.m === M.id && !seen.has(nz(a.name)));
  })();

  const allExerciseNamesInMonth = (() => {
    if (!M) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    M.d.forEach((d) =>
      d.b.forEach((b) =>
        b[1].forEach((x) => {
          const k = nz(x.n);
          if (k && !seen.has(k)) {
            seen.add(k);
            out.push(x.n);
          }
        })
      )
    );
    return out;
  })();

  const otherMonths = pl
    .map((m, idx) => ({ m, idx }))
    .filter(({ idx }) => idx !== S.pm);

  return (
    <div className="space-y-4">
      {/* Month Tabs */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {pl.map((m, i) => (
          <button
            key={m.id || i}
            type="button"
            onClick={() => {
              haptic('light');
              onUpdateState((prev) => ({ ...prev, pm: i, msg: '', msg2: '' }));
            }}
            className={`min-h-[42px] px-4 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 border cursor-pointer ${
              i === S.pm
                ? 'bg-[var(--ac)] border-[var(--ac)] text-white'
                : 'bg-[var(--surface)] border-[var(--line)] text-[var(--tx)]'
            }`}
          >
            {m.n}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            haptic('light');
            onUpdateState((prev) => {
              const cur = prev.plans[prev.user] || [];
              const newM: MonthPlan = {
                id: uid(),
                n: 'Mes ' + (cur.length + 1),
                f: '',
                d: [1, 2, 3].map((idx) => ({
                  n: 'Día ' + idx,
                  wd: [2, 4, 5][idx - 1],
                  t: '',
                  note: '',
                  b: [
                    ['Calentamiento', []],
                    ['Principal', []],
                  ],
                })),
              };
              return {
                ...prev,
                plans: { ...prev.plans, [prev.user]: [...cur, newM] },
                pm: cur.length,
              };
            });
          }}
          className="min-h-[42px] px-4 rounded-xl border border-dashed border-[var(--line)] text-sm text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
        >
          + Mes
        </button>
        {M && (
          <button
            type="button"
            onClick={() => {
              haptic('light');
              setPreviewAsAthlete(true);
            }}
            className="tf-tap min-h-[42px] px-3.5 rounded-xl border border-[var(--ac2)]/45 bg-[var(--ac)]/15 text-xs font-semibold text-[var(--ac2)] inline-flex items-center gap-1.5 ml-auto cursor-pointer hover:bg-[var(--ac)]/25 transition-colors"
          >
            <Eye className="w-4 h-4 shrink-0" />
            <span>Ver como entrenado</span>
          </button>
        )}
      </div>

      {/* Import Routine Row */}
      <button
        type="button"
        onClick={() => {
          haptic('light');
          onOpenImport();
        }}
        className="tf-card w-full p-4 flex items-center gap-3 text-left hover:border-[var(--ac2)]/50 cursor-pointer"
      >
        <span className="w-9 h-9 rounded-xl bg-[var(--ac)]/20 text-[var(--ac2)] flex items-center justify-center shrink-0">
          <Upload className="w-5 h-5" />
        </span>
        <span className="flex-1 min-w-0">
          <b className="block text-sm">Importar Rutina (PDF / Word)</b>
          <span className="block text-xs text-[var(--mut)]">
            Sube un archivo y la app arma la rutina
          </span>
        </span>
        <ChevronRight className="w-5 h-5 text-[var(--mut)] shrink-0" />
      </button>

      {!M ? (
        <p className="text-sm text-[var(--mut)]">Sin plan aún. Crea el primer mes.</p>
      ) : (
        <>
          {/* Month Header & Apply to Calendar */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="tf-card p-4 space-y-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  className="tf-input flex-1 min-w-0 px-3 py-2 text-sm font-semibold"
                  value={M.n}
                  onChange={(e) => updateMonth((m) => ({ ...m, n: e.target.value }))}
                />
                <input
                  type="text"
                  className="tf-input flex-[2] min-w-0 px-3 py-2 text-sm"
                  placeholder="Enfoque del mes"
                  value={M.f}
                  onChange={(e) => updateMonth((m) => ({ ...m, f: e.target.value }))}
                />
                {confirmDeleteMonth ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        haptic('medium');
                        setConfirmDeleteMonth(false);
                        if (onDeleteMonth) {
                          onDeleteMonth(S.pm);
                        } else {
                          onUpdateState((prev) => {
                            const list = [...(prev.plans[prev.user] || [])];
                            const target = list[prev.pm];
                            const nextList = list.filter((_, idx) => idx !== prev.pm);
                            return {
                              ...prev,
                              plans: { ...prev.plans, [prev.user]: nextList },
                              annex: target?.id
                                ? prev.annex.filter((a) => a.m !== target.id)
                                : prev.annex,
                              pm: 0,
                            };
                          });
                        }
                      }}
                      className="min-h-[38px] px-2.5 rounded-lg bg-[var(--danger)] text-white text-xs font-semibold cursor-pointer"
                    >
                      ¿Borrar mes? Sí
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteMonth(false)}
                      className="min-h-[38px] px-2 rounded-lg border border-[var(--line)] text-xs cursor-pointer"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      haptic('light');
                      setConfirmDeleteMonth(true);
                    }}
                    className="min-h-[40px] px-3 text-xs font-medium text-[var(--danger)] cursor-pointer shrink-0"
                  >
                    Eliminar
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-[var(--mut)]">Aplicar desde</span>
                <input
                  type="date"
                  className="tf-input px-2.5 py-2 text-sm"
                  value={applyDate}
                  onChange={(e) => setApplyDate(e.target.value)}
                />
                <select
                  className="tf-input px-2.5 py-2 text-sm"
                  value={applyWeeks}
                  onChange={(e) => setApplyWeeks(+e.target.value)}
                >
                  {[2, 3, 4, 6, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-[var(--mut)]">semanas</span>
                <button
                  type="button"
                  onClick={() => {
                    haptic('success');
                    onApplyPlan(applyDate, applyWeeks);
                  }}
                  className="tf-btn-pri px-4 min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Aplicar al calendario
                </button>
              </div>

              {/* Month-to-month & cross-athlete copy tools */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--line)]/50">
                <button
                  type="button"
                  onClick={handleDuplicateCurrentMonth}
                  className="min-h-[36px] px-3 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] text-xs font-semibold text-[var(--tx)] hover:border-[var(--ac2)]/50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-[var(--ac2)]" />
                  <span>Duplicar mes</span>
                </button>

                {otherMonths.length > 0 && (
                  <select
                    className="tf-input px-2.5 py-2 text-xs min-h-[36px]"
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) handleImportFromOtherMonth(val);
                    }}
                  >
                    <option value="">Traer de otro mes…</option>
                    <optgroup label="Copiar mes completo aquí">
                      {otherMonths.map(({ m, idx }) => (
                        <option key={`m:${idx}`} value={`month:${idx}`}>
                          Todo {m.n}
                          {m.f ? ` · ${m.f}` : ''} ({m.d.length} días)
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Copiar un día específico aquí">
                      {otherMonths.flatMap(({ m, idx }) =>
                        m.d.map((dayItem, dIdx) => (
                          <option key={`d:${idx}:${dIdx}`} value={`day:${idx}:${dIdx}`}>
                            {m.n} · {dayItem.n}
                            {dayItem.t ? ` — ${dayItem.t}` : ''}
                          </option>
                        ))
                      )}
                    </optgroup>
                  </select>
                )}

                {S.users.filter((u) => u !== S.user).length > 0 && (
                  <select
                    className="tf-input px-2.5 py-2 text-xs min-h-[36px]"
                    value=""
                    onChange={(e) => {
                      const targetUser = e.target.value;
                      if (!targetUser) return;
                      onUpdateState((prev) => {
                        const copy = structuredClone(M);
                        const newId = uid();
                        copy.id = newId;
                        const list = [...(prev.plans[targetUser] || []), copy];
                        const monthAnnexes = prev.annex.filter((a) => a.m === M.id);
                        return {
                          ...prev,
                          plans: { ...prev.plans, [targetUser]: list },
                          annex: mergeClonedAnnexes(prev.annex, monthAnnexes, newId),
                          msg: '✓ Mes copiado a ' + targetUser,
                        };
                      });
                    }}
                  >
                    <option value="">Copiar mes a atleta…</option>
                    {S.users
                      .filter((u) => u !== S.user)
                      .map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                  </select>
                )}
                {onBulkUpdateWeights && (
                  <button
                    type="button"
                    onClick={() => {
                      haptic('light');
                      setWeightEditorOpen((v) => !v);
                      setWeightDrafts({});
                    }}
                    className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      weightEditorOpen
                        ? 'border-[var(--ac2)] bg-[var(--ac)]/20 text-[var(--ac2)]'
                        : 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--tx)] hover:border-[var(--ac2)]/50'
                    }`}
                  >
                    <Weight className="w-3.5 h-3.5 text-[var(--ac2)]" />
                    <span>Editar pesos</span>
                  </button>
                )}
              </div>

              {S.msg && <p className="text-xs text-[var(--ok)]">{S.msg}</p>}
            </div>

            {/* Add Single Day Card */}
            <div className="tf-card p-4 space-y-2.5">
              <div>
                <b className="text-sm block">Agregar un solo día al calendario</b>
                <p className="text-xs text-[var(--mut)] mt-0.5">
                  Suma un día suelto sin tocar nada de lo ya planificado.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  className="tf-input flex-1 min-w-[140px] px-3 py-2 text-sm"
                  value={singleDayIdx >= M.d.length ? (M.d.length > 0 ? 0 : -1) : singleDayIdx}
                  onChange={(e) => setSingleDayIdx(+e.target.value)}
                >
                  {M.d.map((d, i) => (
                    <option key={i} value={i}>
                      {d.n}
                      {d.t ? ` · ${d.t}` : ''}
                    </option>
                  ))}
                  <option value={-1}>Día en blanco</option>
                </select>
                <input
                  type="date"
                  className="tf-input px-3 py-2 text-sm"
                  value={singleDayDate}
                  onChange={(e) => setSingleDayDate(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!singleDayDate) return;
                    const clampedIdx =
                      singleDayIdx >= M.d.length ? (M.d.length > 0 ? 0 : -1) : singleDayIdx;
                    const dd = clampedIdx >= 0 ? M.d[clampedIdx] : null;
                    const nm = dd
                      ? `${M.n} · ${dd.n}${dd.t ? ' · ' + dd.t : ''}`
                      : 'Sesión extra';
                    onUpdateState((prev) => {
                      const exists = prev.sessions.some(
                        (x) => x.user === prev.user && x.date === singleDayDate && x.name === nm
                      );
                      if (exists) {
                        return {
                          ...prev,
                          msg2: 'Ya existe ese día en esa fecha; no se modificó nada.',
                        };
                      }
                      const exercises = dd ? exFrom(dd) : [];

                      return {
                        ...prev,
                        sessions: [
                          ...prev.sessions,
                          {
                            id: uid(),
                            user: prev.user,
                            date: singleDayDate,
                            sport: 'Gimnasio',
                            name: nm,
                            mid: M.id,
                            exercises,
                          },
                        ],
                        msg2: `✓ Día agregado el ${singleDayDate.slice(8)}/${singleDayDate.slice(5, 7)}`,
                      };
                    });
                  }}
                  className="tf-btn-pri px-4 min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Agregar día
                </button>
              </div>
              {S.msg2 && <p className="text-xs text-[var(--ac2)]">{S.msg2}</p>}
            </div>
          </div>

          {/* Bulk Weight Editor (Month or Entire Program without deleting months) */}
          {weightEditorOpen && onBulkUpdateWeights && (() => {
            const targetMonths = weightScope === 'all' ? pl : [M];
            const map = new Map<
              string,
              { key: string; name: string; count: number; rawValues: string[]; numericValues: number[] }
            >();
            targetMonths.forEach((mo) => {
              if (!mo) return;
              mo.d.forEach((dy) => {
                dy.b.forEach((bl) => {
                  bl[1].forEach((ex) => {
                    const name = String(ex.n || '').trim();
                    const key = nz(name);
                    if (!key) return;
                    const existing = map.get(key) || {
                      key,
                      name,
                      count: 0,
                      rawValues: [],
                      numericValues: [],
                    };
                    existing.count++;
                    const rv = String(ex.kg ?? '').trim();
                    existing.rawValues.push(rv);
                    const nv = parseFloat(rv);
                    if (rv !== '' && Number.isFinite(nv)) {
                      existing.numericValues.push(nv);
                    }
                    map.set(key, existing);
                  });
                });
              });
            });
            const allRows = Array.from(map.values()).sort((a, b) =>
              a.name.localeCompare(b.name, 'es')
            );
            const q = nz(weightFilter);
            const visibleRows = q ? allRows.filter((r) => nz(r.name).includes(q)) : allRows;
            const changedCount = Object.keys(weightDrafts).length;

            const getRowDisplayCurrent = (row: (typeof allRows)[number]) => {
              const uniqueRaw = Array.from(new Set(row.rawValues));
              if (uniqueRaw.length === 1) {
                return uniqueRaw[0] === '' ? 'Sin peso' : `${uniqueRaw[0]} kg`;
              }
              if (row.numericValues.length > 0) {
                const mn = Math.min(...row.numericValues);
                const mx = Math.max(...row.numericValues);
                return mn === mx ? `${mn} kg` : `${mn}–${mx} kg`;
              }
              return 'Varios';
            };

            const getRowUniformBase = (row: (typeof allRows)[number]): string => {
              const uniqueRaw = Array.from(new Set(row.rawValues));
              return uniqueRaw.length === 1 ? uniqueRaw[0] : '';
            };

            const applyDeltaToRow = (row: (typeof allRows)[number], delta: number) => {
              const curStr =
                Object.prototype.hasOwnProperty.call(weightDrafts, row.key)
                  ? weightDrafts[row.key]
                  : getRowUniformBase(row);
              const parsed = parseFloat(curStr);
              const fallback = row.numericValues.length > 0 ? row.numericValues[0] : 0;
              const base = Number.isFinite(parsed) ? parsed : fallback;
              const nextVal = Math.max(0, Math.round((base + delta) * 10) / 10);
              setWeightDrafts((prev) => ({
                ...prev,
                [row.key]: nextVal === 0 && curStr === '' ? '' : String(nextVal),
              }));
            };

            const applyGlobalDelta = (delta: number) => {
              haptic('light');
              setWeightDrafts((prev) => {
                const next = { ...prev };
                allRows.forEach((row) => {
                  const hasDraft = Object.prototype.hasOwnProperty.call(next, row.key);
                  const curStr = hasDraft ? next[row.key] : getRowUniformBase(row);
                  const parsed = parseFloat(curStr);
                  if (!Number.isFinite(parsed) || parsed <= 0) return;
                  const val = Math.max(0, Math.round((parsed + delta) * 10) / 10);
                  next[row.key] = String(val);
                });
                return next;
              });
            };

            return (
              <div className="tf-card p-4 space-y-3 border-[var(--ac2)]/35">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <b className="text-sm block">Editar pesos del programa</b>
                    <p className="text-xs text-[var(--mut)] mt-0.5">
                      Modifica los kg de forma directa sin borrar meses ni perder sesiones completadas.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWeightEditorOpen(false)}
                    aria-label="Cerrar editor de pesos"
                    className="tf-tap w-9 h-9 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] flex items-center justify-center text-[var(--mut)] hover:text-[var(--tx)] shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Scope & quick global delta */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        haptic('light');
                        setWeightScope('month');
                        setWeightDrafts({});
                      }}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        weightScope === 'month'
                          ? 'bg-[var(--ac)] text-white'
                          : 'text-[var(--mut)] hover:text-[var(--tx)]'
                      }`}
                    >
                      Solo {M.n}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        haptic('light');
                        setWeightScope('all');
                        setWeightDrafts({});
                      }}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        weightScope === 'all'
                          ? 'bg-[var(--ac)] text-white'
                          : 'text-[var(--mut)] hover:text-[var(--tx)]'
                      }`}
                    >
                      Todo el programa ({pl.length})
                    </button>
                  </div>

                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="text-[11px] text-[var(--mut)] mr-1">Ajuste rápido:</span>
                    {[-5, -2.5, 2.5, 5].map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() => applyGlobalDelta(delta)}
                        className="min-h-[32px] px-2.5 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] text-xs font-semibold tabular-nums hover:border-[var(--ac2)]/50 cursor-pointer"
                      >
                        {delta > 0 ? `+${delta}` : delta}
                      </button>
                    ))}
                  </div>
                </div>

                <input
                  type="text"
                  className="tf-input w-full px-3 py-2 text-xs"
                  placeholder="Filtrar ejercicio…"
                  value={weightFilter}
                  onChange={(e) => setWeightFilter(e.target.value)}
                />

                {visibleRows.length === 0 ? (
                  <p className="text-xs text-[var(--mut)] py-2">
                    No hay ejercicios en esta selección.
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--line)]/50 pr-1">
                    {visibleRows.map((row) => {
                      const hasDraft = Object.prototype.hasOwnProperty.call(weightDrafts, row.key);
                      const uniform = getRowUniformBase(row);
                      const displayVal = hasDraft ? weightDrafts[row.key] : uniform;
                      const currentLabel = getRowDisplayCurrent(row);
                      return (
                        <div
                          key={row.key}
                          className="py-2 flex items-center gap-2 min-w-0"
                        >
                          <div className="flex-1 min-w-0">
                            <b className="block text-xs font-semibold truncate">{row.name}</b>
                            <span className="block text-[11px] text-[var(--mut)] tabular-nums">
                              Actual: {currentLabel} · {row.count} {row.count === 1 ? 'vez' : 'veces'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => applyDeltaToRow(row, -2.5)}
                              aria-label={`Bajar peso de ${row.name}`}
                              className="w-8 h-9 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] text-xs font-bold cursor-pointer"
                            >
                              −
                            </button>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder={uniform === '' && row.rawValues.length > 1 ? 'Varios' : 'kg'}
                              value={displayVal}
                              onChange={(e) => {
                                const val = e.target.value;
                                setWeightDrafts((prev) => ({ ...prev, [row.key]: val }));
                              }}
                              className={`tf-input w-20 px-2 py-1.5 text-center text-xs font-semibold tabular-nums ${
                                hasDraft ? 'ring-1 ring-[var(--ac2)] border-[var(--ac2)]' : ''
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => applyDeltaToRow(row, 2.5)}
                              aria-label={`Subir peso de ${row.name}`}
                              className="w-8 h-9 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] text-xs font-bold cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-[var(--mut)] pt-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={weightSyncCalendar}
                    onChange={(e) => setWeightSyncCalendar(e.target.checked)}
                    className="w-4 h-4 accent-[#A259FF]"
                  />
                  <span>
                    Actualizar también sesiones pendientes en el calendario (no toca las completadas)
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {changedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setWeightDrafts({})}
                      className="min-h-[40px] px-3 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] text-xs font-medium text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
                    >
                      Descartar cambios
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={changedCount === 0}
                    onClick={() => {
                      haptic('success');
                      onBulkUpdateWeights(weightScope, weightDrafts, weightSyncCalendar);
                      setWeightDrafts({});
                    }}
                    className="tf-btn-pri min-h-[40px] px-4 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-45 disabled:pointer-events-none"
                  >
                    Guardar pesos{changedCount > 0 ? ` (${changedCount})` : ''}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Clipboard Banner for Copied Day / Block */}
          {(copiedDay || copiedBlock) && (
            <div className="tf-card p-3 border-[var(--ac2)]/40 bg-[var(--ac)]/10 flex flex-wrap items-center justify-between gap-2">
              {copiedDay && (
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <span className="text-xs text-[var(--tx)] truncate">
                    Día copiado:{' '}
                    <b>
                      {copiedDay.day.n}
                      {copiedDay.day.t ? ` · ${copiedDay.day.t}` : ''}
                    </b>{' '}
                    <span className="text-[var(--mut)]">({copiedDay.fromMonthName})</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handlePasteDay}
                      className="tf-btn-pri min-h-[34px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>Pegar día en {M.n}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCopiedDay(null)}
                      aria-label="Limpiar día copiado"
                      className="min-h-[34px] px-2 rounded-lg text-xs text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}
              {copiedBlock && (
                <div className="flex items-center gap-2 text-xs text-[var(--mut)]">
                  <span className="truncate">
                    Bloque copiado: <b className="text-[var(--ac2)]">{copiedBlock.block[0] || 'Bloque'}</b>{' '}
                    ({copiedBlock.fromLabel}) · usa «+ Pegar bloque» en cualquier día
                  </span>
                  <button
                    type="button"
                    onClick={() => setCopiedBlock(null)}
                    aria-label="Limpiar bloque copiado"
                    className="px-1.5 text-xs text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Weekly Weekday Drag-and-Drop Strip */}
          {(M.d.length > 0 || copiedDay) && (
            <WeeklyDayMover
              currentMonthId={M.id}
              days={M.d}
              copiedDay={copiedDay}
              moveFeedback={moveFeedback}
              onMoveDayToWeekday={handleMoveDayToWeekday}
              onCopyDay={handleCopyDay}
              onPasteDayToWeekday={handlePasteDayToWeekday}
              onClearCopiedDay={() => setCopiedDay(null)}
              onJumpToDay={(idx) => {
                const key = getDayKey(S.user, M.id, idx);
                dayCardRefs.current[key]?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                });
              }}
            />
          )}

          {/* Reorderable Day Cards */}
          {(() => {
            const dayStableKeys = getDayKeys(S.user, M.id, M.d.length);
            return (
              <Reorder.Group
                axis="y"
                values={dayStableKeys}
                onReorder={handleReorderDays}
                as="div"
                className="space-y-4"
              >
                {M.d.map((d, di) => {
                  const stableKey = dayStableKeys[di] || `day_${di}`;
                  const dayKey = `${S.user}:${M.id}:${stableKey}`;
                  const blockKeys = getBlockKeys(dayKey, d.b.length);
                  return (
                    <PlanDayItem
                      key={stableKey}
                      dayKey={stableKey}
                      d={d}
                      di={di}
                      blockKeys={blockKeys}
                      M={M}
                      S={S}
                      copiedBlock={copiedBlock}
                      videoDrafts={videoDrafts}
                      setVideoDrafts={setVideoDrafts}
                      onUpdateState={onUpdateState}
                      updateMonth={updateMonth}
                      onReorderBlocks={handleReorderBlocks}
                      onDeleteBlock={handleDeleteBlock}
                      onCopyBlock={handleCopyBlock}
                      onPasteBlockIntoDay={handlePasteBlockIntoDay}
                      onImageUpload={handleImageUpload}
                      onStartCircuitIntervals={onStartCircuitIntervals}
                      onDeleteAnnex={onDeleteAnnex}
                      onSyncDayToCalendar={onSyncDayToCalendar}
                      onCopyDay={handleCopyDay}
                      onDeleteDay={handleDeleteDay}
                      onMoveDayToWeekday={handleMoveDayToWeekday}
                      cardRef={(el) => {
                        dayCardRefs.current[dayKey] = el;
                      }}
                    />
                  );
                })}
              </Reorder.Group>
            );
          })()}

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => {
                haptic('light');
                updateMonth((m) => {
                  const i = m.d.length + 1;
                  m.d.push({
                    n: 'Día ' + i,
                    wd: [2, 4, 5, 6, 0, 1, 3][(i - 1) % 7],
                    t: '',
                    note: '',
                    b: [
                      ['Calentamiento', []],
                      ['Principal', []],
                    ],
                  });
                  return m;
                });
              }}
              className="flex-1 min-h-[44px] rounded-xl border border-dashed border-[var(--line)] text-sm text-[var(--mut)] hover:text-[var(--tx)] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Día de entrenamiento
            </button>
            {copiedDay && (
              <button
                type="button"
                onClick={handlePasteDay}
                className="min-h-[44px] px-4 rounded-xl border border-[var(--ac2)]/45 bg-[var(--ac)]/15 text-sm font-semibold text-[var(--ac2)] hover:bg-[var(--ac)]/25 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>Pegar {copiedDay.day.n} en {M.n}</span>
              </button>
            )}
          </div>

          {/* Orphaned Annexes */}
          {orphanedAnnexes.length > 0 && (
            <div className="tf-card p-4 space-y-3">
              <div>
                <b className="text-sm block">Anexos sin ejercicio vinculado</b>
                <p className="text-xs text-[var(--mut)] mt-0.5">
                  Su ejercicio ya no existe en {M.n}. Vincúlalos a uno o quítalos.
                </p>
              </div>
              {orphanedAnnexes.map((a) => (
                <div key={a.id} className="pt-2 border-t border-[var(--line)]/60 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate">
                      {a.name} · {a.kind === 'img' ? 'imagen' : a.src}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (onDeleteAnnex) {
                          onDeleteAnnex(a.id);
                        } else {
                          onUpdateState((prev) => ({
                            ...prev,
                            annex: prev.annex.filter((it) => it.id !== a.id),
                          }));
                        }
                      }}
                      className="text-[var(--danger)] px-2 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                  <select
                    className="tf-input w-full px-3 py-2 text-xs"
                    value=""
                    onChange={(e) => {
                      const nextName = e.target.value;
                      if (!nextName) return;
                      onUpdateState((prev) => ({
                        ...prev,
                        annex: prev.annex.map((it) =>
                          it.id === a.id ? { ...it, name: nextName } : it
                        ),
                      }));
                    }}
                  >
                    <option value="">Vincular a ejercicio…</option>
                    {allExerciseNamesInMonth.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

