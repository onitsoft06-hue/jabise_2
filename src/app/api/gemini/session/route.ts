// POST /api/gemini/session
// 로그인한 사용자에게만 Gemini Live "임시(ephemeral) 토큰"을 발급해 주는 서버 API입니다.
//  - GEMINI_API_KEY 는 이 서버 코드 안에서만 쓰이며 브라우저로 절대 전달되지 않습니다.
//  - Jarvis의 성격(시스템 지시문)·도구 목록·기억은 서버가 토큰에 "잠가서" 보냅니다.
//    그래서 브라우저(사용자)가 지시문이나 도구를 마음대로 바꿀 수 없습니다.
import { NextResponse } from "next/server";
import { GoogleGenAI, Modality } from "@google/genai";
import { api } from "../../../../../convex/_generated/api";
import { getAuthedConvex } from "@/lib/server/convexAuth";
import { buildInstructions, safeTimeZone } from "@/lib/jarvis/instructions";
import { getToolDefinitions } from "@/lib/jarvis/tools";

// 사용할 Live 모델 (.env.local 의 GEMINI_LIVE_MODEL 로 바꿀 수 있음)
const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL ?? "gemini-3.8-live";

export async function POST(req: Request) {
  // 1) 로그인 확인
  const convex = getAuthedConvex(req);
  if (!convex) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "서버에 GEMINI_API_KEY가 설정되지 않았습니다." },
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

  // 4) Gemini 임시 토큰 발급 (설정을 토큰에 잠금)
  try {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1alpha" } });
    const token = await ai.authTokens.create({
      config: {
        uses: 1, // 이 토큰으로는 세션을 1번만 열 수 있음
        expireTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(), // 세션은 최대 30분
        newSessionExpireTime: new Date(Date.now() + 60 * 1000).toISOString(), // 1분 안에 연결해야 함
        liveConnectConstraints: {
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction: buildInstructions(memories, timeZone),
            // OpenAI 형식의 도구 정의를 Gemini 형식(functionDeclarations)으로 변환
            tools: [
              {
                functionDeclarations: getToolDefinitions().map((t) => ({
                  name: t.name,
                  description: t.description,
                  parametersJsonSchema: t.parameters,
                })),
              },
            ],
            // 내 말과 Jarvis 말을 글자로도 받기(대화 기록용)
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        },
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    if (!token.name) {
      return NextResponse.json({ error: "임시 토큰 응답이 올바르지 않습니다." }, { status: 502 });
    }
    return NextResponse.json(
      { token: token.name, model: LIVE_MODEL },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    // 상세 에러는 서버 로그에만 남기고, 사용자에게는 일반적인 메시지만 보여줍니다.
    console.error("Gemini 임시 토큰 발급 실패:", err);
    return NextResponse.json(
      { error: "음성 세션을 만들지 못했습니다. GEMINI_API_KEY와 사용 한도를 확인해 주세요." },
      { status: 502 },
    );
  }
}

