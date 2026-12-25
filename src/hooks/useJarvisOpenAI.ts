"use client";
// useJarvis: OpenAI Realtime API(WebRTC) 음성 연결을 관리하는 React 훅입니다.
//
// 동작 흐름
//  1) 마이크 권한 요청 → 2) 서버(/api/realtime/session)에서 임시 토큰 받기
//  3) RTCPeerConnection 생성 (내 마이크 → OpenAI, OpenAI 음성 → 스피커)
//  4) 데이터 채널("oai-events")로 자막/이벤트를 주고받기
//  5) 서버 VAD가 내가 말을 시작하면 Jarvis 말을 즉시 끊고, 대화 내용은 Convex에 (암호화되어) 저장
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";
import type { JarvisAnalysers, JarvisPhase, JarvisStatus } from "./jarvisTypes";

// OpenAI가 데이터 채널로 보내는 이벤트 중 우리가 쓰는 필드만 정의
interface RealtimeEvent {
  type: string;
  item_id?: string;
  response_id?: string;
  delta?: string;
  transcript?: string;
  // 도구 호출(response.function_call_arguments.done) 이벤트 필드
  call_id?: string;
  name?: string;
  arguments?: string;
  error?: { code?: string; message?: string };
  response?: {
    id?: string;
    status?: string;
    output?: Array<{
      type?: string;
      role?: string;
      content?: Array<{ type?: string; transcript?: string }>;
    }>;
  };
}

const REALTIME_CALLS_URL = "https://api.openai.com/v1/realtime/calls";

// OpenAI Realtime(WebRTC) 버전의 음성 훅 (OPENAI 크레딧이 있을 때 사용)
export function useJarvisOpenAI() {
  const token = useAuthToken();
  const addMessage = useMutation(api.messages.add);

  // ---- 화면에 영향을 주는 상태 ----
  const [phase, setPhase] = useState<JarvisPhase>("idle");
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Jarvis가 지금 말하고 있는 문장(실시간 자막)
  const [liveAssistant, setLiveAssistant] = useState<{ responseId: string; text: string } | null>(null);
  // 내가 지금 말하는 중인지
  const [userSpeaking, setUserSpeaking] = useState(false);
  // 문제 진단용 로그 (화면의 "진단 로그"에 표시됨)
  const [debug, setDebug] = useState<string[]>([]);
  const pushDebug = useCallback((msg: string) => {
    const time = new Date().toLocaleTimeString("ko-KR");
    setDebug((prev) => [...prev.slice(-39), `${time} ${msg}`]);
  }, []);

  // ---- 화면과 무관한 내부 값(ref) ----
  const tokenRef = useRef<string | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analysersRef = useRef<JarvisAnalysers>({ mic: null, out: null });
  const responseActiveRef = useRef(false); // Jarvis 답변 생성 중?
  const audioPlayingRef = useRef(false); // Jarvis 음성 재생 중?
  const speechStartRef = useRef(new Map<string, number>()); // item_id → 말 시작 시각
  const attemptRef = useRef(0); // 연결 시도 번호 (연결 도중 종료를 감지하기 위함)
  const pausedRef = useRef(false); // 마이크 일시정지 여부
  const handledCallsRef = useRef(new Set<string>()); // 이미 처리한 도구 호출 id (중복 실행 방지)
  const pendingResponseRef = useRef(false); // 답변 생성이 끝나면 새 답변을 시작해야 하는지

  // 최신 로그인 토큰을 ref에 보관 (연결 시점에 가장 새로운 토큰을 쓰기 위해)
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

  // 모든 연결/자원을 깨끗하게 정리
  const cleanup = useCallback(() => {
    attemptRef.current += 1; // 진행 중이던 연결 시도를 무효화
    const dc = dcRef.current;
    const pc = pcRef.current;
    if (dc) {
      dc.onmessage = null;
      dc.onopen = null;
      dc.onclose = null;
    }
    if (pc) {
      pc.onconnectionstatechange = null;
      pc.ontrack = null;
    }
    dc?.close();
    pc?.close();
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.srcObject = null;
    }
    void audioCtxRef.current?.close().catch(() => undefined);

    dcRef.current = null;
    pcRef.current = null;
    micStreamRef.current = null;
    audioElRef.current = null;
    audioCtxRef.current = null;
    analysersRef.current = { mic: null, out: null };
    responseActiveRef.current = false;
    audioPlayingRef.current = false;
    speechStartRef.current.clear();
    handledCallsRef.current.clear();
    pendingResponseRef.current = false;
    pausedRef.current = false;

    setPhase("idle");
    setPaused(false);
    setUserSpeaking(false);
    setLiveAssistant(null);
  }, []);

  // 데이터 채널로 이벤트 전송
  const sendEvent = useCallback((event: Record<string, unknown>) => {
    const dc = dcRef.current;
    if (dc && dc.readyState === "open") dc.send(JSON.stringify(event));
  }, []);

  // 도구 호출 처리: 서버에서 실행 → 결과(function_call_output)를 OpenAI에 돌려주고 → 음성 답변 유도
  const runTool = useCallback(
    async (callId: string, name: string, args: string) => {
      if (handledCallsRef.current.has(callId)) return; // 같은 호출을 두 번 실행하지 않음
      handledCallsRef.current.add(callId);
      pushDebug(`🔧 도구 호출: ${name}`);

      let output: string;
      try {
        const res = await fetch("/api/tools/execute", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenRef.current ?? ""}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name, arguments: args }),
        });
        if (!res.ok) throw new Error(`도구 실행 실패 (${res.status})`);
        output = ((await res.json()) as { output: string }).output;
      } catch (err) {
        console.error("도구 실행 실패:", err);
        output = JSON.stringify({ ok: false, error: "도구를 실행하지 못했습니다." });
      }
      pushDebug(`🔧 도구 결과 전송: ${name}`);

      // 연결이 이미 끊겼다면 보내지 않습니다.
      if (!dcRef.current) return;
      sendEvent({
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: callId, output },
      });
      // 이미 답변이 생성 중이면 끝난 뒤에 시작 (동시에 두 답변을 만들 수 없음)
      if (responseActiveRef.current) pendingResponseRef.current = true;
      else sendEvent({ type: "response.create" });
    },
    [pushDebug, sendEvent],
  );

  // OpenAI → 브라우저 이벤트 처리 (여기서 상태 뱃지와 자막이 결정됩니다)
  const handleEvent = useCallback(
    (ev: RealtimeEvent) => {
      // 진단 로그: 글자 조각(.delta)은 너무 많아서 제외하고 기록
      if (!ev.type.endsWith(".delta")) {
        pushDebug(
          ev.type === "error"
            ? `⚠ error: ${ev.error?.code ?? ""} ${ev.error?.message ?? ""}`
            : `← ${ev.type}`,
        );
      }
      switch (ev.type) {
        // ① 내가 말하기 시작함 → 풀듀플렉스 인터럽션
        case "input_audio_buffer.speech_started": {
          if (ev.item_id) speechStartRef.current.set(ev.item_id, Date.now());
          setUserSpeaking(true);
          setPhase("listening");
          // Jarvis가 말하는 중이었다면 즉시 끊습니다.
          // (서버 VAD가 자동으로도 끊지만, 로컬에서도 바로 소리를 꺼서 반응을 더 빠르게 합니다.)
          if (audioElRef.current && audioPlayingRef.current) audioElRef.current.muted = true;
          if (responseActiveRef.current) sendEvent({ type: "response.cancel" });
          if (audioPlayingRef.current) sendEvent({ type: "output_audio_buffer.clear" });
          break;
        }
        // ② 내가 말을 멈춤 → Jarvis가 생각 중
        case "input_audio_buffer.speech_stopped": {
          setUserSpeaking(false);
          setPhase("thinking");
          break;
        }
        // ③ 내 말이 글자로 변환됨 → 대화 기록 저장
        case "conversation.item.input_audio_transcription.completed": {
          const text = ev.transcript?.trim();
          if (text) {
            const startedAt = (ev.item_id && speechStartRef.current.get(ev.item_id)) || Date.now();
            void saveMessage("user", text, startedAt);
          }
          if (ev.item_id) speechStartRef.current.delete(ev.item_id);
          break;
        }
        // ④ Jarvis 답변 생성 시작
        case "response.created": {
          responseActiveRef.current = true;
          if (!audioPlayingRef.current) setPhase("thinking");
          break;
        }
        // ⑤ Jarvis 음성이 실제로 재생되기 시작 → 소리 켜기
        case "output_audio_buffer.started": {
          audioPlayingRef.current = true;
          if (audioElRef.current) audioElRef.current.muted = false;
          setPhase("speaking");
          break;
        }
        // ⑥ Jarvis 말의 자막 조각(delta)이 도착
        case "response.output_audio_transcript.delta": {
          const responseId = ev.response_id ?? "current";
          const delta = ev.delta ?? "";
          setLiveAssistant((cur) =>
            cur && cur.responseId === responseId
              ? { responseId, text: cur.text + delta }
              : { responseId, text: delta },
          );
          break;
        }
        // ⑦ Jarvis 음성 재생 끝 / 끊김
        case "output_audio_buffer.stopped":
        case "output_audio_buffer.cleared": {
          audioPlayingRef.current = false;
          if (!responseActiveRef.current) setPhase("listening");
          break;
        }
        // ⑧-1 도구 호출 인자가 완성됨 → 서버에서 실행
        case "response.function_call_arguments.done": {
          if (ev.call_id && ev.name) void runTool(ev.call_id, ev.name, ev.arguments ?? "{}");
          break;
        }
        // ⑧ 답변 완료(또는 중단) → 말한 내용을 대화 기록에 저장
        case "response.done": {
          responseActiveRef.current = false;
          const responseId = ev.response?.id ?? "current";
          const text = (ev.response?.output ?? [])
            .filter((o) => o.type === "message" && o.role === "assistant")
            .flatMap((o) => o.content ?? [])
            .map((c) => c.transcript?.trim() ?? "")
            .filter((t) => t.length > 0)
            .join(" ");
          if (text) {
            // 저장이 끝난 뒤에 실시간 자막을 지워서 화면이 깜빡이지 않게 합니다.
            void saveMessage("assistant", text, Date.now()).finally(() => {
              setLiveAssistant((cur) => (cur && cur.responseId === responseId ? null : cur));
            });
          } else {
            setLiveAssistant((cur) => (cur && cur.responseId === responseId ? null : cur));
          }
          if (!audioPlayingRef.current) setPhase("listening");
          // 도구 결과를 받은 뒤 시작해야 할 답변이 대기 중이면 지금 시작
          if (pendingResponseRef.current) {
            pendingResponseRef.current = false;
            sendEvent({ type: "response.create" });
          }
          break;
        }
        // ⑨ 오류
        case "error": {
          const code = ev.error?.code ?? "";
          // "취소할 응답이 없음"은 정상적인 경쟁 상황이라 무시합니다.
          if (code.includes("cancel_not_active") || code.includes("no_audio_to_clear")) break;
          console.error("Realtime 오류:", ev.error);
          setError(ev.error?.message ?? "음성 서비스 오류가 발생했습니다.");
          break;
        }
        default:
          break;
      }
    },
    [saveMessage, sendEvent, pushDebug, runTool],
  );

  // [Activate Jarvis] 연결 시작
  const connect = useCallback(async () => {
    if (pcRef.current) return; // 이미 연결 중이거나 연결됨
    const attempt = ++attemptRef.current;
    const cancelled = () => attempt !== attemptRef.current;

    setError(null);
    setDebug([]);
    setPhase("connecting");

    const authToken = tokenRef.current;
    if (!authToken) {
      setError("로그인이 필요합니다.");
      setPhase("idle");
      return;
    }

    try {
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

      // 2) 서버에서 임시 토큰 받기 (OPENAI_API_KEY는 서버에만 있음)
      const res = await fetch("/api/realtime/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `세션 생성에 실패했습니다. (${res.status})`);
      }
      const { clientSecret } = (await res.json()) as { clientSecret: string };
      pushDebug("임시 토큰 발급 OK");
      if (cancelled()) return;

      // 3) WebRTC 연결 준비
      const pc = new RTCPeerConnection();
      pcRef.current = pc;

      // 오디오 분석기(파형용) 준비
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      // 브라우저 정책으로 "일시정지" 상태일 수 있어 명시적으로 깨웁니다.
      void audioCtx.resume().then(() => pushDebug(`AudioContext: ${audioCtx.state}`));
      const micAnalyser = audioCtx.createAnalyser();
      micAnalyser.fftSize = 256;
      audioCtx.createMediaStreamSource(mic).connect(micAnalyser);
      analysersRef.current.mic = micAnalyser;

      // Jarvis 음성 재생용 <audio> 요소
      const audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioElRef.current = audioEl;

      pc.ontrack = (e) => {
        pushDebug("→ Jarvis 음성 트랙 수신");
        audioEl.srcObject = e.streams[0];
        const outAnalyser = audioCtx.createAnalyser();
        outAnalyser.fftSize = 256;
        audioCtx.createMediaStreamSource(e.streams[0]).connect(outAnalyser);
        analysersRef.current.out = outAnalyser;
      };

      // 내 마이크를 OpenAI로 보냄
      mic.getAudioTracks().forEach((t) => pc.addTrack(t, mic));

      // 이벤트 데이터 채널
      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      dc.onmessage = (m) => {
        try {
          handleEvent(JSON.parse(m.data as string) as RealtimeEvent);
        } catch (err) {
          console.error("이벤트 해석 실패:", err);
        }
      };
      dc.onopen = () => {
        pushDebug("데이터 채널 열림 (인사 요청 전송)");
        setPhase("listening");
        // 활성화되면 Jarvis가 짧게 먼저 인사합니다. (저장된 기억 속 이름이 있으면 이름을 부름)
        sendEvent({
          type: "response.create",
          response: {
            instructions:
              "Greet the user in one short sentence as Jarvis. Use their name if you know it. Then wait.",
          },
        });
      };

      dc.onclose = () => pushDebug("데이터 채널 닫힘");

      pc.onconnectionstatechange = () => {
        pushDebug(`연결 상태: ${pc.connectionState}`);
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          setError("연결이 끊어졌습니다. 다시 활성화해 주세요.");
          cleanup();
        }
      };

      // 4) SDP 교환: 내 제안(offer)을 보내고 OpenAI의 응답(answer)을 받기
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdpRes = await fetch(REALTIME_CALLS_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${clientSecret}`, "Content-Type": "application/sdp" },
        body: offer.sdp,
      });
      if (!sdpRes.ok) {
        // OpenAI가 알려준 실패 이유(예: 크레딧 부족, 한도 초과)를 읽어서 화면에 보여줍니다.
        const raw = await sdpRes.text().catch(() => "");
        let detail = "";
        try {
          const parsed = JSON.parse(raw) as { error?: { code?: string; message?: string } };
          detail = [parsed.error?.code, parsed.error?.message].filter(Boolean).join(" - ");
        } catch {
          detail = raw.slice(0, 200);
        }
        console.error("Realtime 연결 실패:", sdpRes.status, detail);
        throw new Error(
          `음성 서버 연결에 실패했습니다. (${sdpRes.status})${detail ? ` ${detail}` : ""}`,
        );
      }
      const answerSdp = await sdpRes.text();
      if (cancelled()) return;
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      pushDebug("SDP 교환 완료");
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
  }, [cleanup, handleEvent, sendEvent, pushDebug]);

  // [Pause / Mute Mic] 세션은 유지한 채 마이크 입력만 잠시 끄기/켜기
  const togglePause = useCallback(() => {
    const mic = micStreamRef.current;
    if (!mic) return;
    const next = !pausedRef.current;
    pausedRef.current = next;
    mic.getAudioTracks().forEach((t) => {
      t.enabled = !next; // enabled=false 이면 무음이 전송됩니다.
    });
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
