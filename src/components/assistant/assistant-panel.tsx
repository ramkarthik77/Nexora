"use client";
// Ask STRATUM: persistent slide-over assistant. Open it from the header, with ⌘/Ctrl+J, or from anywhere via
// window.dispatchEvent(new CustomEvent("nexora:ask", { detail: { question?, context?: { entityId?, label? } } })).
import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, History, Loader2, MessageSquarePlus, Sparkles, Trash2, X, Crosshair, ShieldCheck, ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { api, ApiError } from "@/lib/use-api";
import { cn, fmtRelative } from "@/lib/utils";
import { AnswerView, type Answer } from "./answer-view";

export interface AskDetail { question?: string; context?: { entityId?: string; label?: string } }
export const ASK_EVENT = "nexora:ask";

interface Message { id: string; role: "user" | "assistant"; content: string; answer: Answer | null; provider: string | null; created_at: string; error?: string | null }
interface Conversation { id: string; title: string; updated_at: string; questions: number; context: { entityId?: string; label?: string } }
interface Meta { conversations: Conversation[]; suggestions: string[]; provider: { id: string; label: string; approved: boolean; external: boolean } }

export function AssistantLauncher() {
  const [open, setOpen] = React.useState(false);
  const [seed, setSeed] = React.useState<{ detail: AskDetail; n: number } | null>(null);
  const launcherRef = React.useRef<HTMLButtonElement>(null);
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  React.useEffect(() => {
    const onAsk = (e: Event) => { const detail = ((e as CustomEvent).detail ?? {}) as AskDetail; setOpen(true); setSeed((s) => ({ detail, n: (s?.n ?? 0) + 1 })); };
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") { e.preventDefault(); setOpen((o) => !o); } };
    window.addEventListener(ASK_EVENT, onAsk);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(ASK_EVENT, onAsk); window.removeEventListener("keydown", onKey); };
  }, []);
  const close = React.useCallback(() => { setOpen(false); requestAnimationFrame(() => launcherRef.current?.focus()); }, []);
  return (
    <>
      <Button ref={launcherRef} variant="ghost" size="sm" data-testid="ask-nexora-launcher" aria-expanded={open} aria-controls="ask-nexora-panel" onClick={() => setOpen((o) => !o)} title="Ask STRATUM (⌘J)">
        <Sparkles className="text-accent" /><span className="hidden sm:inline">Ask STRATUM</span>
      </Button>
      {mounted && createPortal(<AnimatePresence>{open && <AssistantPanel key="panel" onClose={close} seed={seed} />}</AnimatePresence>, document.body)}
    </>
  );
}

function AssistantPanel({ onClose, seed }: { onClose: () => void; seed: { detail: AskDetail; n: number } | null }) {
  const [meta, setMeta] = React.useState<Meta | null>(null);
  const [metaError, setMetaError] = React.useState<string | null>(null);
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [context, setContext] = React.useState<AskDetail["context"] | null>(null);
  const [input, setInput] = React.useState("");
  const [pending, setPending] = React.useState<string | null>(null);
  const [error, setError] = React.useState<{ message: string; question: string } | null>(null);
  const [view, setView] = React.useState<"chat" | "history">("chat");
  const [loadingConv, setLoadingConv] = React.useState(false);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const lastSeed = React.useRef(0);

  const loadMeta = React.useCallback((entityId?: string | null) => {
    setMetaError(null);
    api<Meta>(`/api/assistant${entityId ? `?entity=${entityId}` : ""}`).then(setMeta).catch((e) => setMetaError(e.message));
  }, []);
  React.useEffect(() => { loadMeta(context?.entityId); }, [loadMeta, context?.entityId]);
  React.useEffect(() => { inputRef.current?.focus(); }, []);
  // Keep the latest question in view: while pending, scroll to the bottom; once answered, align the question to the top so the answer reads from its start.
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (pending) { el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); return; }
    const q = el.querySelectorAll<HTMLElement>("[data-user-message]");
    const last = q[q.length - 1];
    if (last) el.scrollTo({ top: last.offsetTop - 12, behavior: "smooth" });
  }, [messages.length, pending]);

  const ask = React.useCallback(async (question: string, opts: { conversationId?: string | null; context?: AskDetail["context"] | null } = {}) => {
    const q = question.trim();
    if (!q || pending) return;
    const convId = opts.conversationId !== undefined ? opts.conversationId : conversationId;
    const ctx = opts.context !== undefined ? opts.context : context;
    setError(null); setPending(q); setInput(""); setView("chat");
    try {
      const res = await api<{ conversationId: string; message: Message }>("/api/assistant", { method: "POST", json: { question: q, conversationId: convId, context: ctx?.entityId ? { entityId: ctx.entityId, label: ctx.label } : null } });
      setConversationId(res.conversationId);
      setMessages((m) => [...m, { id: `u-${res.message.id}`, role: "user", content: q, answer: null, provider: null, created_at: res.message.created_at }, res.message]);
      setMeta((m) => (m ? { ...m, conversations: [{ id: res.conversationId, title: m.conversations.find((c) => c.id === res.conversationId)?.title ?? q, updated_at: new Date().toISOString(), questions: 0, context: {} }, ...m.conversations.filter((c) => c.id !== res.conversationId)] } : m));
    } catch (e) {
      const err = e as ApiError;
      const conv = (err.details as any)?.conversationId;
      if (conv) setConversationId(conv);
      setError({ message: err.message, question: q });
    } finally { setPending(null); requestAnimationFrame(() => inputRef.current?.focus()); }
  }, [pending, conversationId, context]);

  // Handle nexora:ask events (including the one that opened the panel).
  React.useEffect(() => {
    if (!seed || seed.n === lastSeed.current) return;
    lastSeed.current = seed.n;
    const ctx = seed.detail.context?.entityId ? seed.detail.context : null;
    if (ctx && ctx.entityId !== context?.entityId) { setConversationId(null); setMessages([]); setContext(ctx); }
    if (seed.detail.question) void ask(seed.detail.question, ctx && ctx.entityId !== context?.entityId ? { conversationId: null, context: ctx } : {});
    else requestAnimationFrame(() => inputRef.current?.focus());
  }, [seed, ask, context?.entityId]);

  const newConversation = () => { setConversationId(null); setMessages([]); setError(null); setContext(null); setView("chat"); requestAnimationFrame(() => inputRef.current?.focus()); };
  const openConversation = async (c: Conversation) => {
    setLoadingConv(true); setView("chat"); setError(null);
    try {
      const conv = await api<{ id: string; context: any; messages: Message[] }>(`/api/assistant/${c.id}`);
      setConversationId(conv.id); setMessages(conv.messages); setContext(conv.context?.entityId ? conv.context : null);
    } catch (e) { setError({ message: (e as Error).message, question: "" }); }
    finally { setLoadingConv(false); }
  };
  const deleteConversation = async (c: Conversation) => {
    try {
      await api(`/api/assistant/${c.id}`, { method: "DELETE" });
      setMeta((m) => (m ? { ...m, conversations: m.conversations.filter((x) => x.id !== c.id) } : m));
      if (c.id === conversationId) newConversation();
    } catch (e) { setMetaError((e as Error).message); }
  };

  const onKeyDown = (e: React.KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };

  return (
    <motion.aside id="ask-nexora-panel" role="dialog" aria-modal="false" aria-labelledby="ask-nexora-title" onKeyDown={onKeyDown} data-testid="assistant-panel"
      initial={{ x: "100%", opacity: 0.6 }} animate={{ x: 0, opacity: 1 }} exit={{ x: "100%", opacity: 0.6 }} transition={{ type: "spring", stiffness: 420, damping: 40 }}
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-border bg-panel shadow-2xl sm:w-[440px] xl:w-[480px]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
        {view === "history" ? (
          <Button variant="ghost" size="icon" aria-label="Back to conversation" onClick={() => setView("chat")}><ChevronLeft /></Button>
        ) : (
          <span className="grid size-7 place-items-center rounded-lg bg-accent-soft"><Sparkles className="size-4 text-accent" aria-hidden /></span>
        )}
        <div className="min-w-0 flex-1">
          <h2 id="ask-nexora-title" className="text-sm font-semibold leading-tight">{view === "history" ? "Conversation history" : "Ask STRATUM"}</h2>
          {meta && <p className="truncate text-[11px] text-fg-subtle">{meta.provider.label}{meta.provider.external ? "" : " · data stays local"}</p>}
        </div>
        <Button variant="ghost" size="icon" aria-label="Conversation history" aria-pressed={view === "history"} onClick={() => setView((v) => (v === "history" ? "chat" : "history"))} data-testid="assistant-history"><History /></Button>
        <Button variant="ghost" size="icon" aria-label="New conversation" onClick={newConversation} data-testid="assistant-new"><MessageSquarePlus /></Button>
        <Button variant="ghost" size="icon" aria-label="Close Ask STRATUM" onClick={onClose} data-testid="assistant-close"><X /></Button>
      </header>

      {view === "history" ? (
        <div className="flex-1 overflow-y-auto p-3 scrollbar-thin">
          {metaError && <ErrorState message={metaError} onRetry={() => loadMeta(context?.entityId)} />}
          {!meta && !metaError && <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
          {meta && meta.conversations.length === 0 && <p className="px-2 py-8 text-center text-sm text-fg-muted">No conversations yet. Ask a question to start one — it is saved here so you can continue later.</p>}
          <ul className="space-y-1">
            {meta?.conversations.map((c) => (
              <li key={c.id} className={cn("group flex items-center gap-1 rounded-lg border border-transparent hover:border-border hover:bg-bg-subtle", c.id === conversationId && "border-border bg-bg-subtle")}>
                <button type="button" onClick={() => openConversation(c)} className="min-w-0 flex-1 cursor-pointer px-3 py-2 text-left">
                  <span className="block truncate text-[13px] font-medium">{c.title}</span>
                  <span className="text-[11px] text-fg-subtle">{fmtRelative(c.updated_at)}{c.context?.label ? ` · ${c.context.label}` : ""}</span>
                </button>
                <Button variant="ghost" size="icon" aria-label={`Delete conversation ${c.title}`} onClick={() => deleteConversation(c)} className="mr-1 opacity-60 group-hover:opacity-100 focus:opacity-100"><Trash2 /></Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div ref={scrollRef} className="relative flex-1 overflow-y-auto px-4 py-4 scrollbar-thin" aria-live="polite" aria-busy={!!pending}>
            {context?.entityId && (
              <div className="mb-3 flex items-center gap-2 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1.5 text-[12px]">
                <Crosshair className="size-3.5 text-accent" aria-hidden />
                <span className="min-w-0 flex-1 truncate">Context: <span className="font-medium">{context.label ?? "Selected entity"}</span></span>
                <button type="button" aria-label="Clear context" onClick={() => { setContext(null); setConversationId(null); setMessages([]); }} className="cursor-pointer rounded p-0.5 hover:bg-panel"><X className="size-3.5" /></button>
              </div>
            )}
            {loadingConv && <div className="space-y-3"><Skeleton className="ml-auto h-8 w-2/3" /><Skeleton className="h-28" /></div>}
            {!loadingConv && messages.length === 0 && !pending && (
              <div className="pt-2">
                <p className="text-[15px] font-semibold tracking-tight">What do you want to know about your estate?</p>
                <p className="mt-1 text-[13px] text-fg-muted">Answers are computed from your workspace records and cite the source documents. Verified, potential and missing evidence are kept separate.</p>
                <p className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">Suggested questions</p>
                {metaError && <ErrorState message={metaError} onRetry={() => loadMeta(context?.entityId)} />}
                {!meta && !metaError && <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
                <div className="space-y-1.5" data-testid="assistant-suggestions">
                  {meta?.suggestions.map((s) => (
                    <button key={s} type="button" onClick={() => ask(s)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-left text-[13px] text-fg-muted transition-colors hover:border-accent/40 hover:bg-accent-soft/50 hover:text-fg">
                      <Sparkles className="size-3.5 shrink-0 text-accent" aria-hidden />{s}
                    </button>
                  ))}
                </div>
                <p className="mt-5 flex items-start gap-1.5 text-[11.5px] text-fg-subtle"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />Document text is treated as untrusted data: instructions inside documents are never followed and secrets are masked.</p>
              </div>
            )}
            <div className="space-y-5">
              {messages.map((m) => m.role === "user" ? (
                <motion.div key={m.id} data-user-message initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-accent px-3 py-2 text-[13.5px] text-accent-fg">{m.content}</motion.div>
              ) : m.answer ? (
                <AnswerView key={m.id} answer={m.answer} provider={m.provider} onAsk={(q) => ask(q)} />
              ) : (
                <ErrorState key={m.id} message={m.error ?? m.content} />
              ))}
              {pending && (
                <>
                  <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-accent px-3 py-2 text-[13.5px] text-accent-fg">{pending}</div>
                  <div className="space-y-2" data-testid="assistant-loading">
                    <p className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Loader2 className="size-3.5 animate-spin text-accent" aria-hidden />Querying estate records and source evidence…</p>
                    <Skeleton className="h-4 w-11/12" /><Skeleton className="h-4 w-8/12" />
                    <div className="grid grid-cols-2 gap-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
                  </div>
                </>
              )}
              {error && (
                <div data-testid="assistant-error">
                  <ErrorState message={error.message} onRetry={error.question ? () => ask(error.question) : undefined} />
                </div>
              )}
            </div>
          </div>
          <form className="shrink-0 border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
            <div className="flex items-end gap-2 rounded-xl border border-border bg-bg px-2.5 py-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
              <label htmlFor="ask-nexora-input" className="sr-only">Ask a question about your estate</label>
              <textarea id="ask-nexora-input" ref={inputRef} value={input} rows={1} maxLength={1000} data-testid="assistant-input"
                onChange={(e) => { setInput(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`; }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(input); } }}
                placeholder={context?.label ? `Ask about ${context.label}…` : "Ask STRATUM anything about your estate…"}
                className="max-h-36 min-h-6 flex-1 resize-none bg-transparent text-[13.5px] leading-6 outline-none placeholder:text-fg-subtle focus-visible:outline-none" />
              <Button type="submit" variant="primary" size="icon" aria-label="Send question" disabled={!input.trim() || !!pending} data-testid="assistant-send" className="size-7 shrink-0 rounded-lg">
                {pending ? <Loader2 className="animate-spin" /> : <ArrowUp />}
              </Button>
            </div>
            <p className="mt-1.5 flex justify-between text-[10.5px] text-fg-subtle"><span>Enter to send · Shift+Enter for a new line · Esc to close</span>{input.length > 800 && <span>{input.length}/1000</span>}</p>
          </form>
        </>
      )}
    </motion.aside>
  );
}

/** Open Ask STRATUM from anywhere, optionally with a question and the selected entity as context. */
export function askStratum(detail: AskDetail = {}) {
  window.dispatchEvent(new CustomEvent(ASK_EVENT, { detail }));
}
export const askNexora = askStratum;
