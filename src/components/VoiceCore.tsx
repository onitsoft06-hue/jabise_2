"use client";
// VoiceCore: Control Center 중앙 패널 (채팅 중심 + 원클릭 빠른 명령 바 + 음성은 선택)
//  - 상태 뱃지(Idle/Listening/Thinking/Speaking/Paused)
//  - 실시간 대화 기록(Live Conversation Transcript) + 원클릭 빠른 실행 칩 + 채팅 입력창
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

// 채팅창 바로 위에서 클릭 한 번으로 즉시 실행할 수 있는 생활·업무 빠른 명령 칩
const QUICK_COMMANDS: Array<{ label: string; prompt: string }> = [
  {
    label: "☀️ 오늘 종합 브리핑",
    prompt: "오늘 내 할 일 목록이랑 충주·서울 실시간 날씨, 최신 주요 뉴스를 한눈에 짧게 브리핑해줘",
  },
  {
    label: "🎬 영화·예매 찾기",
    prompt: "요즘 극장가 인기 상영 영화 소식 알려주고 영화 예매 페이지 열어줘",
  },
  {
    label: "🌤️ 오늘 날씨",
    prompt: "오늘과 내일 충주 기온이랑 강수확률 등 날씨 예보 알려줘",
  },
  {
    label: "📰 최신 주요 뉴스",
    prompt: "지금 가장 중요한 최신 주요 뉴스 핵심만 요약해줘",
  },
  {
    label: "💱 실시간 환율",
    prompt: "지금 1달러랑 100엔이 원화로 얼마인지 실시간 환율 알려줘",
  },
  {
    label: "✉️ 최근 메일 요약",
    prompt: "Gmail에서 가장 최근에 온 메일 5개 핵심만 요약해줘",
  },
  {
    label: "📅 오늘 일정",
    prompt: "Google Calendar에서 오늘과 이번 주 예정된 일정 확인해줘",
  },
];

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
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [doneTick, setDoneTick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // "✓ 답변 완료" 표시는 4초 뒤에 자동으로 사라집니다.
  useEffect(() => {
    if (doneTick === 0) return;
    const timer = setTimeout(() => setDoneTick(0), 4000);
    return () => clearTimeout(timer);
  }, [doneTick]);

  const connected = status !== "idle" && status !== "connecting";
  const displayStatus: JarvisStatus = chatBusy && status === "idle" ? "thinking" : status;
  const badge = STATUS_BADGE[displayStatus];

  // 새 대화가 생기면 맨 아래로 자동 스크롤
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages?.length, liveAssistant, userSpeaking, chatBusy]);

  // 공통 채팅 전송 함수 (직접 입력 전송과 원클릭 빠른 명령 칩에서 공통 사용)
  async function submitChatMessage(rawText: string, restoreOnError = true) {
    const text = rawText.trim();
    if (!text || chatBusy) return;
    if (!token) {
      setChatError("로그인이 필요합니다.");
      return;
    }
    setChatBusy(true);
    setChatError(null);
    setDoneTick(0);
    if (restoreOnError) setChatInput("");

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
      // 클라우드(Vercel) 등 서버가 PC에서 직접 브라우저를 띄우지 않은 환경에서는 브라우저 새 탭으로 즉시 열어줍니다.
      if (body?.openUrl && !body.launchedOnPc) {
        window.open(body.openUrl, "_blank", "noopener,noreferrer");
      }
      setDoneTick((n) => n + 1);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "전송에 실패했습니다.");
      if (restoreOnError) setChatInput(text);
    } finally {
      setChatBusy(false);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    await submitChatMessage(chatInput, true);
  }

  async function handleClear() {
    if (!window.confirm("대화 기록을 모두 삭제할까요? 되돌릴 수 없습니다.")) return;
    setClearing(true);
    try {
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
            <p className="m-auto text-center text-sm leading-relaxed text-slate-500">
              아래 빠른 실행 버튼을 누르거나 메시지를 보내 대화를 시작해 보세요.
              <br />
              예: “내일 충주 날씨 알려줘” / “CGV 영화 예매 열어줘” / “등록한 내 사이트 API로 조회해줘”
            </p>
          )}

          {messages?.map((m) => (
            <Bubble key={m._id} role={m.role} text={m.content} time={m.timestamp} />
          ))}

          {userSpeaking && <Bubble role="user" text="…" live />}
          {liveAssistant && <Bubble role="assistant" text={liveAssistant} live />}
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
        {!chatBusy && doneTick > 0 && (
          <span className="flex items-center gap-2 text-emerald-300">
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/20 text-[10px]">✓</span>
            답변 완료
          </span>
        )}
      </div>

      {/* 원클릭 빠른 명령 칩 바 */}
      <div className="flex flex-wrap gap-1.5" aria-label="빠른 명령">
        {QUICK_COMMANDS.map((cmd) => (
          <button
            key={cmd.label}
            type="button"
            disabled={chatBusy || !token}
            onClick={() => void submitChatMessage(cmd.prompt, false)}
            className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-jarvis-cyan/50 hover:bg-jarvis-cyan/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {cmd.label}
          </button>
        ))}
      </div>

      {/* 채팅 입력창 */}
      <form onSubmit={handleSend} className="flex gap-2">
        <input
          ref={inputRef}
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder="Jarvis에게 메시지를 입력하세요 (날씨·뉴스·영화 예매·내 API·메일·파일…)"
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
