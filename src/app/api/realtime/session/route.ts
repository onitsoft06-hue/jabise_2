// POST /api/realtime/session
// 로그인한 사용자에게만 OpenAI Realtime "임시(ephemeral) 토큰"을 발급해 주는 서버 API입니다.
//  - OPENAI_API_KEY 는 이 서버 코드 안에서만 쓰이며 브라우저로 절대 전달되지 않습니다.
//  - 브라우저에는 몇 분 뒤 만료되는 임시 토큰만 돌려줍니다.
import { NextResponse } from "next/server";
import { api } from "../../../../../convex/_generated/api";
import { getAuthedConvex } from "@/lib/server/convexAuth";
import { buildInstructions, safeTimeZone } from "@/lib/jarvis/instructions";
import { getToolDefinitions } from "@/lib/jarvis/tools";

// 사용할 Realtime 모델과 목소리 (필요하면 환경변수로 바꿀 수 있습니다)
const REALTIME_MODEL = process.env.OPENAI_REALTIME_MODEL ?? "gpt-realtime";
const REALTIME_VOICE = process.env.OPENAI_REALTIME_VOICE ?? "marin";

export async function POST(req: Request) {
  // 1) 로그인 확인: Authorization 헤더의 Convex 토큰이 없으면 거절
  const convex = getAuthedConvex(req);
  if (!convex) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "서버에 OPENAI_API_KEY가 설정되지 않았습니다." },
      { status: 500 },
    );
  }

  // 2) 클라이언트가 알려준 시간대(없으면 서울)
  let timeZone = "Asia/Seoul";
  try {
    const body = (await req.json()) as { timeZone?: string };
    timeZone = safeTimeZone(body.timeZone);
  } catch {
    // body가 없어도 괜찮습니다.
  }

  // 3) "이 사용자의" 기억을 Convex에서 불러옵니다. (토큰이 위조/만료됐으면 여기서 실패)
  let memories;
  try {
    memories = await convex.query(api.memories.list, {});
  } catch {
    return NextResponse.json({ error: "인증이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 });
  }

  // 4) OpenAI에 임시 토큰 발급 요청
  const upstream = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      expires_after: { anchor: "created_at", seconds: 600 }, // 토큰은 10분 안에 연결에 써야 함
      session: {
        type: "realtime",
        model: REALTIME_MODEL,
        instructions: buildInstructions(memories, timeZone),
        audio: {
          input: {
            // 내 음성을 글자로 변환(대화 기록용)
            transcription: { model: "gpt-4o-mini-transcribe" },
            noise_reduction: { type: "near_field" },
            // 서버 VAD: 말이 시작/끝나는 것을 서버가 감지하고,
            // 사용자가 말하기 시작하면 Jarvis의 답변을 즉시 중단(interrupt_response)합니다.
            turn_detection: {
              type: "server_vad",
              threshold: 0.5,
              prefix_padding_ms: 300,
              silence_duration_ms: 600,
              create_response: true,
              interrupt_response: true,
            },
          },
          output: { voice: REALTIME_VOICE },
        },
        // Jarvis가 사용할 수 있는 도구 목록 (모델이 필요할 때 스스로 호출)
        tools: getToolDefinitions(),
        tool_choice: "auto",
      },
    }),
  });

  if (!upstream.ok) {
    // 상세 에러는 서버 로그에만 남기고, 사용자에게는 일반적인 메시지만 보여줍니다.
    console.error("OpenAI client_secrets 실패:", upstream.status, await upstream.text());
    return NextResponse.json(
      { error: "음성 세션을 만들지 못했습니다. API 키와 사용 권한을 확인해 주세요." },
      { status: 502 },
    );
  }

  const data = (await upstream.json()) as { value?: string; expires_at?: number };
  if (!data.value) {
    return NextResponse.json({ error: "임시 토큰 응답이 올바르지 않습니다." }, { status: 502 });
  }

  // 브라우저에는 임시 토큰만 전달 (캐시 금지)
  return NextResponse.json(
    { clientSecret: data.value, expiresAt: data.expires_at ?? null, model: REALTIME_MODEL },
    { headers: { "Cache-Control": "no-store" } },
  );
}

