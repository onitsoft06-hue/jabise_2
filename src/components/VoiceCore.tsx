"use client";
// VoiceCore: Control Center 중앙 패널 (채팅 중심 + 음성은 선택)
//  - 상태 뱃지(Idle/Listening/Thinking/Speaking/Paused)
//  - 실시간 대화 기록(Live Conversation Transcript) + 채팅 입력창
//  - 🎙 음성 모드(접이식): 파형 + Activate / Pause·Resume / Stop 버튼
import { FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";
import { useJarvis, type JarvisStatus } from "@/hooks/useJarvis";
import { Waveform } from "@/components/Waveform";

// 상태별 뱃지 문구/색상
const STATUS_BADGE: Record<JarvisStatus, { label: string; className: string }> = {
  idle: { label: "Idle", className: "bg-white/5 text-slate-300" },
  connecting: { label: "Connecting", className: "bg-amber-500/10 text-amber-300 animate-pulse" },
  listening: { label: "Listening", className: "bg-cyan-500/10 text-cyan-300" },
  thinking: { label: "Thinking", className: "bg-violet-500/10 text-violet-300 animate-pulse" },
  speaking: { label: "Speaking", className: "bg-emerald-500/10 text-emerald-300" },
  paused: { label: "Paused", className: "bg-amber-500/10 text-amber-300" },
};

export function VoiceCore() {
  const {
    status,
    error,
    liveAssistant,
    userSpeaking,
    debug,
    analysersRef,
    connect,
    disconnect,
    togglePause,
  } = useJarvis();

  const token = useAuthToken();
  const messages = useQuery(api.messages.list);
  const clearMessages = useMutation(api.messages.clear);
  const [clearing, setClearing] = useState(false);

  // ---- 채팅 상태 ----
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false); // Jarvis가 답변을 만드는 중
  const [chatError, setChatError] = useState<string | null>(null);
  const [doneAt, setDoneAt] = useState<number | null>(null); // 마지막 답변이 완료된 시각 ("✓ 답변 완료" 표시용)
  const inputRef = useRef<HTMLInputElement>(null);

  // "✓ 답변 완료" 표시는 4초 뒤에 자동으로 사라집니다.
  useEffect(() => {
    if (doneAt === null) return;
    const timer = setTimeout(() => setDoneAt(null), 4000);
    return () => clearTimeout(timer);
  }, [doneAt]);

  const connected = status !== "idle" && status !== "connecting";
  // 채팅으로 답변을 기다리는 중에는 "Thinking" 으로 표시
  const displayStatus: JarvisStatus = chatBusy && status === "idle" ? "thinking" : status;
  const badge = STATUS_BADGE[displayStatus];

  // 새 대화가 생기면 맨 아래로 자동 스크롤
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages?.length, liveAssistant, userSpeaking, chatBusy]);

  // 채팅 전송: 서버(/api/chat)가 Gemini와 대화(도구 실행 포함)하고 결과를 DB에 저장합니다.
  // 내 메시지와 Jarvis 답변은 Convex 실시간 구독으로 대화창에 자동 표시됩니다.
  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    if (!token) {
      setChatError("로그인이 필요합니다.");
      return;
    }
    setChatBusy(true);
    setChatError(null);
    setDoneAt(null);
    setChatInput("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `전송에 실패했습니다. (${res.status})`);
      }
      const body = (await res.json().catch(() => null)) as {
        reply?: string;
        openUrl?: string | null;
        launchedOnPc?: boolean;
      } | null;
      // 서버가 PC에서 직접 브라우저를 띄우지 못한 환경이라면 브라우저 새 탭으로 열어줍니다.
      if (body?.openUrl && !body.launchedOnPc) {
        window.open(body.openUrl, "_blank", "noopener,noreferrer");
      }
      setDoneAt(Date.now()); // 답변 완료 표시
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "전송에 실패했습니다.");
      setChatInput(text); // 실패하면 입력한 글을 되돌려 다시 보낼 수 있게 합니다.
    } finally {
      setChatBusy(false);
      // 입력창이 다시 활성화된 뒤 포커스를 돌려줘서 바로 다음 질문을 입력할 수 있게 합니다.
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }

  async function handleClear() {
    if (!window.confirm("대화 기록을 모두 삭제할까요? 되돌릴 수 없습니다.")) return;
    setClearing(true);
    try {
      // 한 번에 최대 500개씩 지우므로, 남았으면 반복합니다.
      let hasMore = true;
      while (hasMore) {
        const result = await clearMessages({});
        hasMore = result.hasMore;
      }
    } finally {
      setClearing(false);
    }
  }

  return (
    <section className="glass flex min-h-[28rem] flex-1 flex-col gap-3 p-5">
      {/* 제목 + 상태 뱃지 */}
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.25em] text-jarvis-cyan">JARVIS CORE</h2>
        <span
          className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${badge.className}`}
          aria-live="polite"
        >
          <span className="h-2 w-2 rounded-full bg-current" />
          {badge.label}
        </span>
      </div>

      {/* 실시간 대화 기록 */}
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold tracking-[0.2em] text-slate-400">LIVE TRANSCRIPT</h3>
          <button
            onClick={() => void handleClear()}
            disabled={clearing || !messages?.length}
            className="text-[11px] text-slate-500 hover:text-red-300 disabled:opacity-30"
          >
            🔒 암호화 저장 · 기록 지우기
          </button>
        </div>

        <div className="flex max-h-[26rem] min-h-56 flex-1 flex-col gap-2 overflow-y-auto rounded-xl bg-black/20 p-3">
          {messages === undefined && <p className="text-sm text-slate-500">불러오는 중...</p>}
          {messages?.length === 0 && !liveAssistant && !userSpeaking && !chatBusy && (
            <p className="m-auto text-center text-sm text-slate-500">
              아래 입력창에 메시지를 보내 대화를 시작해 보세요.
              <br />
              예: “내 이름은 민수야, 기억해줘” / “내일까지 우유 사기 추가해줘”
            </p>
          )}

          {messages?.map((m) => (
            <Bubble key={m._id} role={m.role} text={m.content} time={m.timestamp} />
          ))}

          {/* 아직 저장되기 전의 실시간 자막(음성 모드) */}
          {userSpeaking && <Bubble role="user" text="…" live />}
          {liveAssistant && <Bubble role="assistant" text={liveAssistant} live />}
          {/* 채팅 답변을 기다리는 중 */}
          {chatBusy && <Bubble role="assistant" text="Jarvis가 생각 중이에요…" live />}
          <div ref={endRef} />
        </div>
      </div>

      {/* 답변 진행 상태 표시: 생성 중 → 완료 */}
      <div className="h-5 text-xs" aria-live="polite">
        {chatBusy && (
          <span className="flex items-center gap-2 text-violet-300">
            <span className="h-2 w-2 animate-pulse rounded-full bg-violet-400" />
            답변 생성 중…
          </span>
        )}
        {!chatBusy && doneAt !== null && (
          <span className="flex items-center gap-2 text-emerald-300">
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/20 text-[10px]">✓</span>
            답변 완료
          </span>
        )}
      </div>

      {/* 채팅 입력창 */}
      <form onSubmit={handleSend} className="flex gap-2">
        <input
          ref={inputRef}
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder="Jarvis에게 메시지를 입력하세요"
          maxLength={2000}
          disabled={chatBusy}
          autoComplete="off"
          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-4 py-2.5 text-sm outline-none focus:border-jarvis-cyan disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={chatBusy || chatInput.trim().length === 0}
          className="rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 px-5 py-2.5 text-sm font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {chatBusy ? "..." : "전송"}
        </button>
      </form>
      {chatError && (
        <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {chatError}
        </p>
      )}

      {/* 음성 모드 (선택) */}
      <details className="rounded-xl bg-black/20 px-4 py-2 text-sm text-slate-300" open={connected}>
        <summary className="cursor-pointer select-none text-xs text-slate-400">🎙 음성 모드 (선택)</summary>
        <div className="mt-3 flex flex-col gap-3">
          <Waveform analysersRef={analysersRef} status={status} />

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={() => void connect()}
              disabled={status !== "idle"}
              className="rounded-full bg-gradient-to-r from-cyan-500 to-emerald-500 px-6 py-2.5 text-sm font-semibold text-black shadow-lg shadow-cyan-500/20 transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {status === "connecting" ? "연결 중..." : "🎙 Activate Jarvis"}
            </button>
            <button
              onClick={togglePause}
              disabled={!connected}
              className="rounded-full border border-white/15 px-5 py-2.5 text-sm text-slate-200 transition hover:border-amber-300 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-30"
            >
              {status === "paused" ? "▶ Resume" : "⏸ Pause"}
            </button>
            <button
              onClick={disconnect}
              disabled={status === "idle"}
              className="rounded-full border border-white/15 px-5 py-2.5 text-sm text-slate-200 transition hover:border-red-300 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-30"
            >
              ⏹ Stop
            </button>
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-center text-sm text-red-300">
              {error}
            </p>
          )}

          {/* 문제 해결용 진단 로그 */}
          <details className="rounded-lg bg-black/20 px-3 py-2 text-xs text-slate-400" open={debug.length > 0 && !connected}>
            <summary className="cursor-pointer select-none">🛠 진단 로그 ({debug.length})</summary>
            <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
              {debug.length === 0 ? "아직 기록이 없습니다." : debug.join("\n")}
            </pre>
          </details>
        </div>
      </details>
    </section>
  );
}

// 말풍선 한 개 (user = 오른쪽, assistant = 왼쪽)
function Bubble({
  role,
  text,
  time,
  live,
}: {
  role: "user" | "assistant" | "system";
  text: string;
  time?: number;
  live?: boolean;
}) {
  const isUser = role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
          isUser
            ? "rounded-br-sm bg-cyan-500/15 text-cyan-50"
            : "rounded-bl-sm bg-emerald-500/10 text-emerald-50"
        } ${live ? "opacity-80" : ""}`}
      >
        <p className="whitespace-pre-wrap break-words">{text}</p>
        {time && (
          <p className="mt-1 text-[10px] text-slate-500">{new Date(time).toLocaleTimeString("ko-KR")}</p>
        )}
      </div>
    </div>
  );
}
