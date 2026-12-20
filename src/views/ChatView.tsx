import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  Lock,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  Weight,
} from 'lucide-react';
import { haptic } from '../lib/audioHaptics';
import { iso, todayStr } from '../lib/metrics';
import type { ChatEventType, ChatMessage } from '../types/trazik';

interface ChatViewProps {
  isCoach: boolean;
  myUid: string;
  activeAthlete: string;
  linkedAthletes: Array<{ name: string; uid: string; unread: number }>;
  coachName: string;
  hasLinkedCoach: boolean;
  isCurrentAthleteLinked: boolean;
  messages: ChatMessage[];
  errorMsg?: string;
  onSelectAthlete: (athleteName: string) => void;
  onSendMessage: (text: string) => Promise<void>;
  onDeleteMessage?: (msg: ChatMessage) => Promise<void>;
  onRetryMessage?: (msg: ChatMessage) => void;
  onReconnect?: () => void;
  onOpenSession: (sessionId: string) => void;
  onOpenCloud: () => void;
  onOpenNotifications: () => void;
  onMarkThreadRead: () => void;
}

function formatDayGroupLabel(ts: number): string {
  const d = new Date(ts);
  const dateStr = iso(d);
  const today = todayStr();
  if (dateStr === today) return 'Hoy';
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  if (dateStr === iso(yest)) return 'Ayer';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function EventIcon({ type }: { type?: ChatEventType }) {
  if (type === 'session_done') {
    return (
      <span className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
        <CheckCircle2 className="w-4 h-4" />
      </span>
    );
  }
  if (type === 'weight_edit') {
    return (
      <span className="w-8 h-8 rounded-xl bg-[var(--ac)]/20 text-[var(--ac2)] flex items-center justify-center shrink-0">
        <Weight className="w-4 h-4" />
      </span>
    );
  }
  if (type === 'day_sync') {
    return (
      <span className="w-8 h-8 rounded-xl bg-sky-500/20 text-sky-300 flex items-center justify-center shrink-0">
        <RefreshCw className="w-4 h-4" />
      </span>
    );
  }
  return (
    <span className="w-8 h-8 rounded-xl bg-[var(--ac)]/20 text-[var(--ac2)] flex items-center justify-center shrink-0">
      <ClipboardList className="w-4 h-4" />
    </span>
  );
}

export function ChatView({
  isCoach,
  myUid,
  activeAthlete,
  linkedAthletes,
  coachName,
  hasLinkedCoach,
  isCurrentAthleteLinked,
  messages,
  errorMsg,
  onSelectAthlete,
  onSendMessage,
  onDeleteMessage,
  onRetryMessage,
  onReconnect,
  onOpenSession,
  onOpenCloud,
  onOpenNotifications,
  onMarkThreadRead,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastThreadRef = useRef(activeAthlete);

  const canChat = isCoach ? isCurrentAthleteLinked : hasLinkedCoach;

  const hasUnreadIncoming = useMemo(
    () =>
      messages.some(
        (m) =>
          m.senderUid !== myUid &&
          m.deliveryState !== 'sending' &&
          m.deliveryState !== 'failed' &&
          (isCoach ? !m.readByCoach : !m.readByAthlete)
      ),
    [messages, myUid, isCoach]
  );

  const grouped = useMemo(() => {
    const out: Array<{ label: string; items: ChatMessage[] }> = [];
    for (const msg of messages) {
      const label = formatDayGroupLabel(msg.createdAt);
      const last = out[out.length - 1];
      if (!last || last.label !== label) {
        out.push({ label, items: [msg] });
      } else {
        last.items.push(msg);
      }
    }
    return out;
  }, [messages]);

  useEffect(() => {
    if (canChat && hasUnreadIncoming) {
      onMarkThreadRead();
    }
  }, [canChat, hasUnreadIncoming, onMarkThreadRead]);

  useEffect(() => {
    const switchedThread = lastThreadRef.current !== activeAthlete;
    lastThreadRef.current = activeAthlete;
    bottomRef.current?.scrollIntoView({
      behavior: switchedThread ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [messages.length, activeAthlete]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || !canChat) return;
    setDraft('');
    haptic('light');
    inputRef.current?.focus();
    // Fire optimistically without blocking composer so rapid-fire messages feel instant
    void onSendMessage(cleaned).catch(() => {
      // Error state and inline retry button are tracked directly on the failed message bubble
    });
  };

  const handleConfirmDelete = async (msg: ChatMessage) => {
    if (!onDeleteMessage || deletingId) return;
    setDeletingId(msg.id);
    haptic('light');
    try {
      await onDeleteMessage(msg);
      setConfirmDeleteId(null);
    } catch {
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-166px)] min-h-[420px] max-h-[820px] space-y-2.5">
      {/* Coach Athlete Switcher (only linked athletes have real-time chat) */}
      {isCoach && linkedAthletes.length > 0 && (
        <div
          data-no-swipe="true"
          className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5 shrink-0"
        >
          {linkedAthletes.map((ath) => {
            const active = ath.name === activeAthlete;
            return (
              <button
                key={ath.uid}
                type="button"
                onClick={() => {
                  haptic('light');
                  onSelectAthlete(ath.name);
                }}
                className={`tf-tap min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--ac)] border-[var(--ac)] text-white'
                    : 'bg-[var(--surface)] border-[var(--line)] text-[var(--mut)] hover:text-[var(--tx)]'
                }`}
              >
                <span className="truncate max-w-[140px]">{ath.name}</span>
                {ath.unread > 0 && (
                  <span
                    className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold inline-flex items-center justify-center tabular-nums ${
                      active ? 'bg-white text-[var(--ac)]' : 'bg-pink-500 text-white'
                    }`}
                  >
                    {ath.unread}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Chat Container */}
      <div className="tf-card flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 border-b border-[var(--line)]/70 flex items-center justify-between gap-3 bg-[var(--surface)]">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[var(--ac)]/20 text-[var(--ac2)] flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold truncate leading-tight">
                {isCoach ? activeAthlete || 'Chat privado' : coachName || 'Tu entrenador'}
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--mut)] truncate">
                <Lock className="w-3 h-3 shrink-0" />
                {isCoach
                  ? isCurrentAthleteLinked
                    ? `Chat privado · solo tú y ${activeAthlete}`
                    : 'Perfil local sin cuenta vinculada'
                  : hasLinkedCoach
                  ? 'Chat privado · solo tú y tu entrenador'
                  : 'Sin entrenador vinculado'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              haptic('light');
              onOpenNotifications();
            }}
            aria-label="Abrir notificaciones"
            title="Notificaciones"
            className="tf-tap w-10 h-10 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] flex items-center justify-center text-[var(--ac2)] shrink-0 cursor-pointer"
          >
            <BellRing className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {!canChat ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-3">
            <span className="w-14 h-14 rounded-2xl bg-[var(--surface-2)] border border-[var(--line)] text-[var(--ac2)] flex items-center justify-center">
              <Lock className="w-6 h-6" />
            </span>
            <div className="space-y-1 max-w-xs">
              <b className="block text-sm font-bold text-[var(--tx)]">
                {isCoach
                  ? 'Este entrenado aún no tiene cuenta en la app'
                  : 'Conecta con tu entrenador para chatear'}
              </b>
              <p className="text-xs text-[var(--mut)] leading-relaxed">
                {isCoach
                  ? 'El chat privado y las notificaciones en tiempo real solo funcionan con entrenados que hayan aceptado tu invitación con su correo.'
                  : 'Cuando tu entrenador te invite con tu correo y aceptes la invitación, podrás escribirle aquí y ver cada actualización de tu plan.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                haptic('light');
                onOpenCloud();
              }}
              className="tf-btn-pri min-h-[42px] px-4 rounded-xl text-xs font-semibold cursor-pointer"
            >
              {isCoach ? 'Invitar entrenado' : 'Ver invitaciones'}
            </button>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-4">
              {errorMsg && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-2.5">
                  <span className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                    <span className="leading-snug break-words">{errorMsg}</span>
                  </span>
                  {onReconnect && (
                    <button
                      type="button"
                      onClick={() => {
                        haptic('light');
                        onReconnect();
                      }}
                      className="tf-tap shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-[11px] font-semibold text-amber-100 cursor-pointer"
                    >
                      Reintentar
                    </button>
                  )}
                </div>
              )}

              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 space-y-2">
                  <MessageCircle className="w-8 h-8 text-[var(--mut)] opacity-50" />
                  <b className="text-sm font-semibold text-[var(--tx)]">
                    Tu canal directo está listo
                  </b>
                  <p className="text-xs text-[var(--mut)] max-w-xs leading-relaxed">
                    Escribe un mensaje para empezar. Aquí también aparecerán los cambios de plan o ejercicios y cada entrenamiento finalizado.
                  </p>
                </div>
              ) : (
                grouped.map((group) => (
                  <div key={group.label} className="space-y-2.5">
                    <div className="flex justify-center">
                      <span className="text-[10.5px] font-semibold text-[var(--mut)] tracking-wide">
                        {group.label}
                      </span>
                    </div>

                    {group.items.map((msg) => {
                      if (msg.kind === 'event') {
                        const isDone = msg.eventType === 'session_done';
                        const canDeleteEvt = Boolean(onDeleteMessage && msg.senderUid === myUid);
                        const confirmingEvt = confirmDeleteId === msg.id;
                        return (
                          <div
                            key={msg.id}
                            className={`rounded-2xl border px-3 py-2.5 flex items-start gap-2.5 mx-auto max-w-[94%] sm:max-w-[82%] ${
                              isDone
                                ? 'border-emerald-500/35 bg-emerald-500/10'
                                : 'border-[var(--ac2)]/30 bg-[var(--surface-2)]/85'
                            }`}
                          >
                            <EventIcon type={msg.eventType} />
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-[var(--tx)] truncate">
                                  {msg.senderName}
                                </span>
                                <span className="text-[10px] text-[var(--mut)] tabular-nums shrink-0">
                                  {formatClock(msg.createdAt)}
                                </span>
                              </div>
                              <p className="text-xs text-[var(--tx)]/90 leading-snug break-words">
                                {msg.text}
                              </p>
                              <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                                {msg.sessionId ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      haptic('light');
                                      onOpenSession(msg.sessionId!);
                                    }}
                                    className="text-[11px] font-semibold text-[var(--ac2)] hover:underline cursor-pointer"
                                  >
                                    Ver sesión
                                  </button>
                                ) : (
                                  <span />
                                )}
                                {canDeleteEvt &&
                                  (confirmingEvt ? (
                                    <span className="inline-flex items-center gap-2 text-[10.5px]">
                                      <button
                                        type="button"
                                        disabled={deletingId === msg.id}
                                        onClick={() => void handleConfirmDelete(msg)}
                                        className="font-semibold text-rose-300 hover:underline cursor-pointer disabled:opacity-50"
                                      >
                                        {deletingId === msg.id ? 'Borrando…' : 'Eliminar'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
                                      >
                                        Cancelar
                                      </button>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      aria-label="Eliminar aviso"
                                      title="Eliminar"
                                      onClick={() => {
                                        haptic('light');
                                        setConfirmDeleteId(msg.id);
                                      }}
                                      className="inline-flex items-center gap-1 text-[10.5px] text-[var(--mut)] hover:text-rose-300 cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  ))}
                              </div>
                            </div>
                          </div>
                        );
                      }

                      const mine = msg.senderUid === myUid;
                      const readByOther = isCoach ? Boolean(msg.readByAthlete) : Boolean(msg.readByCoach);
                      const isSending = msg.deliveryState === 'sending';
                      const isFailed = msg.deliveryState === 'failed';
                      const confirmingDelete = confirmDeleteId === msg.id;
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[82%] sm:max-w-[72%] rounded-2xl px-3.5 py-2.5 text-sm leading-snug break-words whitespace-pre-wrap transition-opacity ${
                              mine
                                ? isFailed
                                  ? 'bg-rose-500/20 border border-rose-400/50 text-[var(--tx)] rounded-br-md'
                                  : `bg-[var(--ac)] text-white rounded-br-md ${isSending ? 'opacity-80' : ''}`
                                : 'bg-[var(--surface-2)] border border-[var(--line)] text-[var(--tx)] rounded-bl-md'
                            }`}
                          >
                            {msg.text}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 px-1 text-[10px] text-[var(--mut)] tabular-nums flex-wrap justify-end">
                            <span>{formatClock(msg.createdAt)}</span>
                            {mine && isFailed ? (
                              <button
                                type="button"
                                onClick={() => {
                                  haptic('light');
                                  onRetryMessage?.(msg);
                                }}
                                className="inline-flex items-center gap-1 text-rose-300 font-semibold hover:underline cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>No enviado · Reintentar</span>
                              </button>
                            ) : mine && isSending ? (
                              <Clock className="w-3 h-3 opacity-75 animate-pulse" />
                            ) : mine ? (
                              readByOther ? (
                                <CheckCheck className="w-3.5 h-3.5 text-[var(--ac2)]" />
                              ) : (
                                <Check className="w-3 h-3 opacity-75" />
                              )
                            ) : null}
                            {mine && onDeleteMessage &&
                              (confirmingDelete ? (
                                <span className="inline-flex items-center gap-1.5 ml-1">
                                  <button
                                    type="button"
                                    disabled={deletingId === msg.id}
                                    onClick={() => void handleConfirmDelete(msg)}
                                    className="font-semibold text-rose-300 hover:underline cursor-pointer disabled:opacity-50"
                                  >
                                    {deletingId === msg.id ? 'Borrando…' : 'Eliminar'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="text-[var(--mut)] hover:text-[var(--tx)] cursor-pointer"
                                  >
                                    Cancelar
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  aria-label="Eliminar mensaje"
                                  title="Eliminar mensaje"
                                  onClick={() => {
                                    haptic('light');
                                    setConfirmDeleteId(msg.id);
                                  }}
                                  className="ml-0.5 p-0.5 text-[var(--mut)]/80 hover:text-rose-300 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={handleSubmit}
              className="shrink-0 p-2.5 sm:p-3 border-t border-[var(--line)]/70 bg-[var(--surface)] flex items-end gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={draft}
                maxLength={1500}
                autoComplete="off"
                enterKeyHint="send"
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  isCoach
                    ? `Escribe a ${activeAthlete}…`
                    : 'Escribe un mensaje a tu entrenador…'
                }
                className="tf-input flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 text-sm rounded-2xl"
              />
              <button
                type="submit"
                disabled={!draft.trim()}
                aria-label="Enviar mensaje"
                className="tf-tap tf-btn-pri w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45 disabled:pointer-events-none"
              >
                <Send className="w-4.5 h-4.5" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
