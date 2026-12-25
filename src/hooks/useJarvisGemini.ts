"use client";
// useJarvisGemini: Gemini Live API(WebSocket) 음성 연결을 관리하는 React 훅입니다.
//
// 동작 흐름
//  1) 마이크 권한 요청 → 2) 서버(/api/gemini/session)에서 임시 토큰 받기
//  3) 임시 토큰으로 Gemini Live에 WebSocket 직접 연결
//  4) 마이크 소리(16kHz PCM)를 계속 전송, Gemini 음성(24kHz PCM)을 받아 재생
//  5) 서버 VAD가 내가 말을 시작하면 interrupted 신호 → 재생 중인 소리를 즉시 끊음
//  6) 도구 호출(toolCall)은 서버 API로 실행하고 결과를 돌려줌
//  7) 대화 내용은 Convex에 (암호화되어) 저장
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { GoogleGenAI, type FunctionCall, type LiveServerMessage, type Session } from "@google/genai";
import { api } from "../../convex/_generated/api";
import type { JarvisAnalysers, JarvisPhase, JarvisStatus } from "./jarvisTypes";

const DEFAULT_OUTPUT_RATE = 24000; // Gemini 음성 출력 기본 샘플레이트
const GREETING_PROMPT =
  "[system] The user just activated you. Greet them in one short sentence as Jarvis. Use their name if you know it. Then wait.";

// ArrayBuffer(바이너리) → base64 문자열
function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function useJarvisGemini() {
  const token = useAuthToken();
  const addMessage = useMutation(api.messages.add);

  // ---- 화면에 영향을 주는 상태 ----
  const [phase, setPhase] = useState<JarvisPhase>("idle");
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liveAssistant, setLiveAssistant] = useState<{ seq: number; text: string } | null>(null);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [debug, setDebug] = useState<string[]>([]);

  const pushDebug = useCallback((msg: string) => {
    const time = new Date().toLocaleTimeString("ko-KR");
    setDebug((prev) => [...prev.slice(-39), `${time} ${msg}`]);
  }, []);

  // ---- 화면과 무관한 내부 값(ref) ----
  const tokenRef = useRef<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const readyRef = useRef(false); // setupComplete 수신 후에만 마이크 소리를 보냄
  const closingRef = useRef(false); // 우리가 직접 종료하는 중인지
  const micStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const outGainRef = useRef<GainNode | null>(null);
  const analysersRef = useRef<JarvisAnalysers>({ mic: null, out: null });
  const activeSourcesRef = useRef(new Set<AudioBufferSourceNode>()); // 재생 대기/재생 중인 음성 조각들
  const nextStartRef = useRef(0); // 다음 음성 조각을 재생할 시각
  const generatingRef = useRef(false); // Jarvis가 답변을 만드는 중인지
  const pendingToolsRef = useRef(0); // 실행 중인 도구 개수
  const pausedRef = useRef(false);
  const attemptRef = useRef(0); // 연결 시도 번호 (연결 도중 종료를 감지)
  const seqRef = useRef(0); // 답변 번호
  const handledCallsRef = useRef(new Set<string>()); // 이미 처리한 도구 호출 id
  const inBufRef = useRef({ text: "", startedAt: 0 }); // 내 말(자막) 누적
  const outBufRef = useRef({ text: "", seq: 0 }); // Jarvis 말(자막) 누적
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // 대화 한 줄을 Convex에 저장 (서버에서 암호화됨)
  const saveMessage = useCallback(
    (role: "user" | "assistant", content: string, timestamp: number) => {
      return addMessage({ role, content, timestamp }).catch((err) => {
        console.error("대화 저장 실패:", err);
      });
    },
    [addMessage],
  );

  // 쌓아둔 "내 말"을 대화 기록으로 저장
  const flushUser = useCallback(() => {
    const { text, startedAt } = inBufRef.current;
    inBufRef.current = { text: "", startedAt: 0 };
    const clean = text.trim();
    if (clean) void saveMessage("user", clean, startedAt || Date.now());
  }, [saveMessage]);

  // 쌓아둔 "Jarvis 말"을 대화 기록으로 저장
  const flushAssistant = useCallback(() => {
    const { text, seq } = outBufRef.current;
    // 다음 답변을 위해 새 버퍼(새 번호)를 준비합니다.
    seqRef.current += 1;
    outBufRef.current = { text: "", seq: seqRef.current };
    const clean = text.trim();
    const clearLive = () => setLiveAssistant((cur) => (cur && cur.seq === seq ? null : cur));
    if (clean) {
      // 저장이 끝난 뒤에 실시간 자막을 지워서 화면이 깜빡이지 않게 합니다.
      void saveMessage("assistant", clean, Date.now()).finally(clearLive);
    } else {
      clearLive();
    }
  }, [saveMessage]);

  // 재생 중이던 Jarvis 음성을 즉시 모두 멈춤 (말 끊기)
  const stopPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      src.onended = null;
      try {
        src.stop();
      } catch {
        // 이미 끝난 소리는 무시
      }
    }
    activeSourcesRef.current.clear();
    nextStartRef.current = 0;
  }, []);

  // 모든 연결/자원을 깨끗하게 정리
  const cleanup = useCallback(() => {
    attemptRef.current += 1; // 진행 중이던 연결 시도를 무효화
    closingRef.current = true;
    readyRef.current = false;
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    silenceTimerRef.current = null;

    stopPlayback();
    if (workletRef.current) {
      workletRef.current.port.onmessage = null;
      workletRef.current.disconnect();
    }
    try {
      sessionRef.current?.close();
    } catch {
      // 이미 닫힘
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    void captureCtxRef.current?.close().catch(() => undefined);
    void playCtxRef.current?.close().catch(() => undefined);

    sessionRef.current = null;
    workletRef.current = null;
    micStreamRef.current = null;
    captureCtxRef.current = null;
    playCtxRef.current = null;
    outGainRef.current = null;
    analysersRef.current = { mic: null, out: null };
    generatingRef.current = false;
    pendingToolsRef.current = 0;
    pausedRef.current = false;
    handledCallsRef.current.clear();
    inBufRef.current = { text: "", startedAt: 0 };
    outBufRef.current = { text: "", seq: outBufRef.current.seq };

    setPhase("idle");
    setPaused(false);
    setUserSpeaking(false);
    setLiveAssistant(null);
  }, [stopPlayback]);

  // Gemini가 보낸 음성 조각(base64 PCM)을 스피커로 재생 예약
  const playChunk = useCallback((base64: string, mimeType?: string) => {
    const ctx = playCtxRef.current;
    const outGain = outGainRef.current;
    if (!ctx || !outGain) return;

    // "audio/pcm;rate=24000" 에서 샘플레이트 추출
    const rate = Number(/rate=(\d+)/.exec(mimeType ?? "")?.[1]) || DEFAULT_OUTPUT_RATE;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const int16 = new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

    const buffer = ctx.createBuffer(1, float32.length, rate);
    buffer.copyToChannel(float32, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(outGain);

    // 이전 조각이 끝나는 시각에 이어서 재생 (끊김 없이)
    const startAt = Math.max(ctx.currentTime + 0.02, nextStartRef.current);
    source.start(startAt);
    nextStartRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      // 모든 음성이 다 재생됐고 답변 생성도 끝났다면 다시 "듣는 중"
      if (
        activeSourcesRef.current.size === 0 &&
        !generatingRef.current &&
        pendingToolsRef.current === 0
      ) {
        setPhase("listening");
      }
    };
  }, []);

  // "내가 말하는 중" 표시: 자막이 계속 오는 동안 유지, 잠시 멈추면 "생각 중"으로 전환
  const bumpUserSpeaking = useCallback(() => {
    setUserSpeaking(true);
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    silenceTimerRef.current = setTimeout(() => {
      setUserSpeaking(false);
      if (!generatingRef.current && pendingToolsRef.current === 0) setPhase("thinking");
    }, 1200);
  }, []);

  // 도구 호출 처리: 서버에서 실행 → 결과를 Gemini에 돌려줌
  const runTools = useCallback(
    async (calls: FunctionCall[]) => {
      const fresh = calls.filter((c) => c.id && !handledCallsRef.current.has(c.id));
      if (fresh.length === 0) return;
      fresh.forEach((c) => handledCallsRef.current.add(c.id as string));

      pendingToolsRef.current += fresh.length;
      setPhase("thinking");

      const responses = await Promise.all(
        fresh.map(async (fc) => {
          const name = fc.name ?? "";
          pushDebug(`🔧 도구 호출: ${name}`);
          let output: string;
          try {
            const res = await fetch("/api/tools/execute", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${tokenRef.current ?? ""}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ name, arguments: fc.args ?? {} }),
            });
            if (!res.ok) throw new Error(`도구 실행 실패 (${res.status})`);
            output = ((await res.json()) as { output: string }).output;
          } catch (err) {
            console.error("도구 실행 실패:", err);
            output = JSON.stringify({ ok: false, error: "도구를 실행하지 못했습니다." });
          }
          return { id: fc.id, name, response: { output } };
        }),
      );

      pendingToolsRef.current = Math.max(0, pendingToolsRef.current - fresh.length);
      pushDebug(`🔧 도구 결과 전송 (${responses.length}개)`);
      // 연결이 이미 끊겼다면 보내지 않습니다.
      sessionRef.current?.sendToolResponse({ functionResponses: responses });
    },
    [pushDebug],
  );

  // Gemini → 브라우저 메시지 처리 (상태 뱃지와 자막이 여기서 결정됩니다)
  const handleMessage = useCallback(
    (msg: LiveServerMessage) => {
      // 세션 준비 완료 → 마이크 전송 시작 + Jarvis가 먼저 인사
      if (msg.setupComplete) {
        pushDebug("← setupComplete (인사 요청 전송)");
        readyRef.current = true;
        setPhase("listening");
        sessionRef.current?.sendRealtimeInput({ text: GREETING_PROMPT });
      }

      // 도구 호출 요청
      if (msg.toolCall?.functionCalls?.length) {
        flushUser();
        void runTools(msg.toolCall.functionCalls);
      }

      const sc = msg.serverContent;
      if (!sc) return;

      // 내가 끼어들어 Jarvis 말이 끊김 → 재생 중인 소리 즉시 중단 (풀듀플렉스 인터럽션)
      if (sc.interrupted) {
        pushDebug("← interrupted (재생 중단)");
        stopPlayback();
        generatingRef.current = false;
        flushAssistant();
        setPhase("listening");
        bumpUserSpeaking();
      }

      // 내 말이 글자로 변환됨 (조각 단위로 도착)
      if (sc.inputTranscription?.text) {
        if (!inBufRef.current.text) inBufRef.current.startedAt = Date.now();
        inBufRef.current.text += sc.inputTranscription.text;
        if (!generatingRef.current) setPhase("listening");
        bumpUserSpeaking();
      }

      // Jarvis 음성 데이터 도착
      for (const part of sc.modelTurn?.parts ?? []) {
        const data = part.inlineData?.data;
        if (!data) continue;
        if (!generatingRef.current) {
          generatingRef.current = true;
          flushUser(); // 내 말을 먼저 저장해서 대화 순서를 맞춥니다.
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          setUserSpeaking(false);
        }
        setPhase("speaking");
        playChunk(data, part.inlineData?.mimeType);
      }

      // Jarvis 말이 글자로 변환됨 (실시간 자막)
      if (sc.outputTranscription?.text) {
        flushUser();
        outBufRef.current.text += sc.outputTranscription.text;
        setLiveAssistant({ seq: outBufRef.current.seq, text: outBufRef.current.text });
      }

      // 한 번의 답변이 끝남 → 대화 기록 저장
      if (sc.turnComplete) {
        generatingRef.current = false;
        flushUser();
        flushAssistant();
        if (activeSourcesRef.current.size === 0 && pendingToolsRef.current === 0) {
          setPhase("listening");
        }
      }
    },
    [bumpUserSpeaking, flushAssistant, flushUser, playChunk, pushDebug, runTools, stopPlayback],
  );

  // [Activate Jarvis] 연결 시작
  const connect = useCallback(async () => {
    if (phase !== "idle" || sessionRef.current || captureCtxRef.current) return;
    const attempt = ++attemptRef.current;
    const cancelled = () => attempt !== attemptRef.current;

    setError(null);
    setDebug([]);
    setPhase("connecting");
    closingRef.current = false;

    const authToken = tokenRef.current;
    if (!authToken) {
      setError("로그인이 필요합니다.");
      setPhase("idle");
      return;
    }

    try {
      // 브라우저 자동재생 정책: 오디오 컨텍스트는 "버튼 클릭 직후"에 만들어야 소리가 납니다.
      const captureCtx = new AudioContext();
      const playCtx = new AudioContext();
      captureCtxRef.current = captureCtx;
      playCtxRef.current = playCtx;
      void captureCtx.resume();
      void playCtx.resume();

      // 1) 마이크 권한 + 입력 스트림
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (cancelled()) {
        mic.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = mic;
      const micTrack = mic.getAudioTracks()[0];
      pushDebug(
        `마이크: "${micTrack?.label ?? "없음"}" (enabled=${micTrack?.enabled}, muted=${micTrack?.muted}, ${micTrack?.readyState})`,
      );

      // 2) 서버에서 임시 토큰 받기 (GEMINI_API_KEY는 서버에만 있음)
      const res = await fetch("/api/gemini/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `세션 생성에 실패했습니다. (${res.status})`);
      }
      const { token: ephemeralToken, model } = (await res.json()) as { token: string; model: string };
      pushDebug(`임시 토큰 발급 OK (${model})`);
      if (cancelled()) return;

      // 3) 오디오 파이프라인: 마이크 → (분석기) → 16kHz PCM 변환 워크릿 → 전송
      const micAnalyser = captureCtx.createAnalyser();
      micAnalyser.fftSize = 256;
      const micSource = captureCtx.createMediaStreamSource(mic);
      micSource.connect(micAnalyser);
      analysersRef.current.mic = micAnalyser;

      await captureCtx.audioWorklet.addModule("/worklets/pcm-capture.js");
      if (cancelled()) return;
      const worklet = new AudioWorkletNode(captureCtx, "pcm-capture");
      workletRef.current = worklet;
      worklet.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
        // 준비 전이거나 일시정지 중이면 보내지 않습니다.
        if (!readyRef.current || pausedRef.current) return;
        sessionRef.current?.sendRealtimeInput({
          audio: { data: bufferToBase64(e.data), mimeType: "audio/pcm;rate=16000" },
        });
      };
      micSource.connect(worklet);
      // 워크릿이 계속 동작하도록 "소리 0"으로 출력에 연결해 둡니다.
      const silent = captureCtx.createGain();
      silent.gain.value = 0;
      worklet.connect(silent).connect(captureCtx.destination);

      // 재생 파이프라인: Jarvis 음성 → 볼륨 → (분석기) → 스피커
      const outGain = playCtx.createGain();
      const outAnalyser = playCtx.createAnalyser();
      outAnalyser.fftSize = 256;
      outGain.connect(outAnalyser);
      outAnalyser.connect(playCtx.destination);
      outGainRef.current = outGain;
      analysersRef.current.out = outAnalyser;

      // 4) Gemini Live에 임시 토큰으로 직접 연결
      //    (시스템 지시문/도구/기억은 서버가 토큰에 잠가 놓았으므로 config는 비워 둡니다)
      const ai = new GoogleGenAI({ apiKey: ephemeralToken, httpOptions: { apiVersion: "v1alpha" } });
      const session = await ai.live.connect({
        model,
        config: {},
        callbacks: {
          onopen: () => pushDebug("WebSocket 열림"),
          onmessage: (m) => {
            try {
              handleMessage(m);
            } catch (err) {
              console.error("메시지 처리 실패:", err);
            }
          },
          onerror: (e) => {
            console.error("Gemini Live 오류:", e);
            pushDebug(`⚠ error: ${String(e.message ?? e).slice(0, 200)}`);
          },
          onclose: (e) => {
            pushDebug(`WebSocket 닫힘 (${e.code} ${e.reason})`);
            if (!closingRef.current) {
              const reason = e.reason ? ` ${e.reason}` : "";
              cleanup();
              setError(`연결이 종료되었습니다. (${e.code})${reason}`);
            }
          },
        },
      });
      if (cancelled()) {
        session.close();
        return;
      }
      sessionRef.current = session;
    } catch (err) {
      if (cancelled()) return;
      let message = err instanceof Error ? err.message : "연결에 실패했습니다.";
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        message = "마이크 권한이 필요합니다. 브라우저 주소창에서 마이크를 허용해 주세요.";
      } else if (err instanceof DOMException && err.name === "NotFoundError") {
        message = "사용 가능한 마이크를 찾을 수 없습니다.";
      }
      cleanup();
      setError(message);
    }
  }, [cleanup, handleMessage, phase, pushDebug]);

  // [Pause / Mute Mic] 세션은 유지한 채 마이크 입력만 잠시 끄기/켜기
  const togglePause = useCallback(() => {
    const mic = micStreamRef.current;
    if (!mic) return;
    const next = !pausedRef.current;
    pausedRef.current = next;
    mic.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    // 일시정지하면 "오디오 스트림 종료"를 알려서 서버가 대기 중인 말을 마무리하게 합니다.
    if (next) sessionRef.current?.sendRealtimeInput({ audioStreamEnd: true });
    setPaused(next);
  }, []);

  // [Disconnect] 완전히 종료
  const disconnect = useCallback(() => {
    cleanup();
  }, [cleanup]);

  // 화면이 사라질 때(로그아웃 등) 자동으로 연결 종료
  useEffect(() => cleanup, [cleanup]);

  const status: JarvisStatus = phase !== "idle" && phase !== "connecting" && paused ? "paused" : phase;

  return {
    status,
    paused,
    error,
    liveAssistant: liveAssistant?.text ?? "",
    userSpeaking,
    debug,
    analysersRef,
    connect,
    disconnect,
    togglePause,
  };
}
