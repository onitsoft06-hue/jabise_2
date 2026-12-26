// POST /api/chat
// 글자(채팅)로 Jarvis와 대화하는 서버 API입니다. (음성/마이크 불필요, Filesystem MCP & 외부 앱 도구 연동)
//  1) 로그인 확인 → 2) 기억과 최근 대화를 불러와 Gemini에게 전달
//  3) Gemini가 도구(할 일/기억)를 호출하면 서버에서 실행하고 결과를 돌려줌 (최대 5번 반복)
//  4) 사용자 메시지와 Jarvis 답변을 Convex에 (암호화되어) 저장 → 화면에 실시간 표시
import { NextResponse } from "next/server";
import { GoogleGenAI, ThinkingLevel, type Content, type GenerateContentResponse } from "@google/genai";
import { api } from "../../../../convex/_generated/api";
import { getAuthedConvex } from "@/lib/server/convexAuth";
import { buildInstructions, safeTimeZone } from "@/lib/jarvis/instructions";
import { getToolDefinitions } from "@/lib/jarvis/tools";
import { executeTool, ToolAuthError, UnknownToolError } from "@/lib/server/tools/run";

// 채팅에 사용할 텍스트 모델 목록 (앞에서부터 시도, 막히면 다음 모델로 자동 전환)
//  - .env.local 의 GEMINI_CHAT_MODEL 을 지정하면 그 모델을 가장 먼저 시도합니다.
//  - 측정 결과: gemini-3.1-flash-lite + ThinkingLevel.MINIMAL 조합이 약 0.7~1.3초로 가장 빠르고 정확합니다.
//  - gemini-3.5-flash-lite 를 2순위 백업으로 두고, 일일 무료 한도(20회)가 작은 일반 flash 모델은 마지막 비상용으로만 둡니다.
const CHAT_MODELS = [
  ...(process.env.GEMINI_CHAT_MODEL ? [process.env.GEMINI_CHAT_MODEL] : []),
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
];
const MODEL_TIMEOUT_MS = 25_000; // 모델 하나당 최대 대기 시간 (8~12초 걸리는 도구 호출 응답이 중간에 끊겨 502가 나지 않도록 25초 확보)
const HEDGE_MS = 6_500; // 첫 모델이 6.5초 이상 응답이 없을 때만 백업 모델을 추가 호출 (무료 티어 분당 요청 한도 보호)
const MAX_TOOL_ROUNDS = 5; // 도구 호출 반복 상한 (무한 반복 방지)
const MAX_MESSAGE_LENGTH = 2000;
const HISTORY_LIMIT = 20; // 이전 대화 몇 개까지 기억해서 이어갈지

type StoredMessage = { role: "user" | "assistant" | "system"; content: string };

// 저장된 대화를 Gemini 형식으로 변환
//  - 이전에 오류로 답변(assistant)을 받지 못한 채 남은 연속된 user 메시지가 있으면,
//    하나로 합치지 않고 가장 마지막 질문만 남겨서 이전 실패한 질문들이 한꺼번에 재실행되는 현상을 막습니다.
function toContents(history: StoredMessage[], newMessage: string): Content[] {
  const contents: Content[] = [];
  const push = (role: "user" | "model", text: string) => {
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      if (role === "user") last.parts = [{ text }];
      else last.parts?.push({ text });
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  };
  for (const m of history) {
    if (m.role === "system") continue;
    push(m.role === "user" ? "user" : "model", m.content);
  }
  push("user", newMessage);
  return contents;
}

export async function POST(req: Request) {
  // 1) 로그인 확인
  const convex = getAuthedConvex(req);
  if (!convex) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "서버에 GEMINI_API_KEY가 설정되지 않았습니다." }, { status: 500 });
  }

  // 2) 입력 검증
  let message: string;
  let timeZone = "Asia/Seoul";
  try {
    const body = (await req.json()) as { message?: unknown; timeZone?: unknown };
    if (typeof body.message !== "string") throw new Error("message");
    message = body.message.trim();
    if (typeof body.timeZone === "string") timeZone = safeTimeZone(body.timeZone);
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (message.length === 0) {
    return NextResponse.json({ error: "메시지를 입력해 주세요." }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json({ error: `메시지는 ${MAX_MESSAGE_LENGTH}자 이하로 입력해 주세요.` }, { status: 400 });
  }

  // 3) "내" 기억과 최근 대화 불러오기 (토큰이 위조/만료됐으면 여기서 실패)
  let memories;
  let history: StoredMessage[];
  try {
    const [m, h] = await Promise.all([
      convex.query(api.memories.list, {}),
      convex.query(api.messages.list, {}),
    ]);
    memories = m;
    history = h.slice(-HISTORY_LIMIT);
  } catch {
    return NextResponse.json({ error: "인증이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 });
  }

  // 4) 사용자 메시지를 먼저 저장 (화면에 바로 표시됨)
  try {
    await convex.mutation(api.messages.add, { role: "user", content: message, timestamp: Date.now() });
  } catch (err) {
    console.error("사용자 메시지 저장 실패:", err);
    return NextResponse.json({ error: "메시지를 저장하지 못했습니다." }, { status: 500 });
  }

  // 5) Gemini 호출 + 도구 실행 반복
  try {
    const ai = new GoogleGenAI({ apiKey });
    const config = {
      systemInstruction: buildInstructions(memories, timeZone, "text"),
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      tools: [
        {
          functionDeclarations: getToolDefinitions().map((t) => ({
            name: t.name,
            description: t.description,
            parametersJsonSchema: t.parameters,
          })),
        },
      ],
    };
    const contents = toContents(history, message);

    // 단일 모델 호출 (AbortController + Promise.race 하드 타임아웃으로 네트워크 멈춤을 완벽히 방지)
    const callModelWithTimeout = async (
      model: string,
      reqContents: Content[],
      withTools = true,
      timeoutMs = MODEL_TIMEOUT_MS,
    ): Promise<GenerateContentResponse> => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          ai.models.generateContent({
            model,
            contents: reqContents,
            config: {
              systemInstruction: config.systemInstruction,
              thinkingConfig: config.thinkingConfig,
              ...(withTools ? { tools: config.tools } : {}),
              abortSignal: controller.signal,
            },
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error(`TIMEOUT_${model}`));
            }, timeoutMs);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    // 여러 모델에 Hedged Request(2.5초 간격 동시 요청)를 보내 가장 먼저 도착한 응답을 채택
    const raceModels = (reqContents: Content[], withTools = true): Promise<{ res: GenerateContentResponse; modelIndex: number }> =>
      new Promise((resolve, reject) => {
        let settled = false;
        let nextIndex = 0;
        let launched = 0;
        let failures = 0;
        let lastError: unknown;
        const timers: ReturnType<typeof setTimeout>[] = [];

        const finish = () => {
          settled = true;
          timers.forEach(clearTimeout);
        };

        const launch = () => {
          if (settled || nextIndex >= CHAT_MODELS.length) return;
          const index = nextIndex++;
          launched++;
          if (nextIndex < CHAT_MODELS.length) {
            timers.push(setTimeout(launch, HEDGE_MS));
          }

          callModelWithTimeout(CHAT_MODELS[index], reqContents, withTools)
            .then((res) => {
              if (settled) return;
              finish();
              resolve({ res, modelIndex: index });
            })
            .catch((err) => {
              if (settled) return;
              lastError = err;
              failures++;
              const status = (err as { status?: number }).status;
              console.warn(`채팅 모델 ${CHAT_MODELS[index]} 실패(${status ?? (err as Error).message})`);
              if (status === 401 || status === 403) {
                finish();
                reject(err);
              } else if (nextIndex < CHAT_MODELS.length) {
                launch();
              } else if (failures === launched) {
                finish();
                reject(lastError);
              }
            });
        };
        launch();
      });

    let pinnedIndex: number | null = null;
    const executedToolsLog: Array<{ name: string; output: string }> = [];

    const generate = async (): Promise<GenerateContentResponse> => {
      // 1라운드: 가장 빠른 모델을 경쟁시켜 선택
      if (pinnedIndex === null) {
        const { res, modelIndex } = await raceModels(contents, true);
        pinnedIndex = modelIndex;
        return res;
      }

      // 2라운드 이상(도구 호출 직후): 1라운드 모델의 thoughtSignature 서명 호환을 위해 같은 모델을 먼저 호출
      try {
        return await callModelWithTimeout(CHAT_MODELS[pinnedIndex], contents, true);
      } catch (err) {
        console.warn(`2라운드 고정 모델(${CHAT_MODELS[pinnedIndex]}) 지연/실패 → 서명 없는 안전 폴백 전환`, (err as Error).message);
        // 만약 고정 모델이 느리거나 실패하면, 이미 실행된 도구 결과를 평문으로 정리해 모든 모델 중 가장 빠른 모델로 최종 답변 생성 (400 서명 오류 방지)
        const toolSummary = executedToolsLog.map((t) => `[도구 ${t.name} 실행 결과]: ${t.output}`).join("\n");
        const fallbackContents = toContents(
          history,
          `${message}\n\n(참고: 방금 서버에서 도구를 실행한 결과는 아래와 같습니다. 이 결과를 바탕으로 사용자에게 자연스럽게 답변하세요.)\n${toolSummary}`,
        );
        const { res } = await raceModels(fallbackContents, false);
        return res;
      }
    };

    let reply = "";
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await generate();
      const calls = response.functionCalls;
      const modelContent = response.candidates?.[0]?.content;

      // 도구 호출이 없으면 최종 답변
      if (!calls || calls.length === 0 || !modelContent) {
        reply = response.text?.trim() ?? "";
        break;
      }
      if (round === MAX_TOOL_ROUNDS) {
        reply = "요청을 처리하는 데 도구를 너무 많이 호출해서 중단했어요. 조금 더 간단히 말씀해 주세요.";
        break;
      }

      // 모델의 도구 호출 요청을 대화에 이어 붙이고, 실행 결과를 돌려줍니다.
      contents.push(modelContent);
      const parts = await Promise.all(
        calls.map(async (fc) => {
          let output: string;
          try {
            output = await executeTool(convex, fc.name ?? "", fc.args ?? {});
          } catch (err) {
            if (err instanceof ToolAuthError) throw err; // 인증 만료는 바깥에서 처리
            output = JSON.stringify({
              ok: false,
              error: err instanceof UnknownToolError ? "알 수 없는 도구입니다." : "도구 실행에 실패했습니다.",
            });
          }
          executedToolsLog.push({ name: fc.name ?? "tool", output });
          return { functionResponse: { id: fc.id, name: fc.name, response: { output } } };
        }),
      );
      contents.push({ role: "user", parts });
    }

    if (!reply) reply = "죄송해요, 답변을 만들지 못했어요. 다시 말씀해 주시겠어요?";

    // 6) Jarvis 답변 저장 (저장에 실패해도 답변은 돌려줌)
    await convex
      .mutation(api.messages.add, { role: "assistant", content: reply, timestamp: Date.now() })
      .catch((err) => console.error("답변 저장 실패:", err));

    // 만약 open_target 또는 booking_navigator 도구가 실행되었다면 열어야 할 URL과 로컬 PC 실행 여부를 응답에 함께 담아 보냅니다.
    let openUrl: string | null = null;
    let launchedOnPc = false;
    for (const item of executedToolsLog) {
      if (item.name === "open_target" || item.name === "booking_navigator") {
        try {
          const parsedOut = JSON.parse(item.output) as { url?: string; launched_on_pc?: boolean };
          if (typeof parsedOut.url === "string") openUrl = parsedOut.url;
          if (parsedOut.launched_on_pc === true) launchedOnPc = true;
        } catch {
          // 무시
        }
      }
    }

    return NextResponse.json({ reply, openUrl, launchedOnPc }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ToolAuthError) {
      return NextResponse.json({ error: "인증이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 });
    }
    console.error("채팅 처리 실패:", err);
    const status = (err as { status?: number }).status;
    if (status === 429) {
      return NextResponse.json({ error: "Gemini 사용 한도에 도달했어요. 잠시 후 다시 시도해 주세요." }, { status: 429 });
    }
    return NextResponse.json({ error: "답변을 만들지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
}
