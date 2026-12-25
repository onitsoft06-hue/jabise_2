// 도구 실행 공용 함수: 음성(/api/tools/execute)과 채팅(/api/chat)이 함께 사용합니다.
//  1) 활동 로그에 "실행 중" 기록 → 2) 도구 실행 → 3) 활동 로그를 "성공/실패"로 갱신
//  4) AI에게 돌려줄 결과 문자열(JSON)을 반환
import type { ConvexHttpClient } from "convex/browser";
import { api } from "../../../../convex/_generated/api";
import { toolHandlers } from "./index";
import { ToolInputError } from "./types";

// 등록되지 않은 도구 이름
export class UnknownToolError extends Error {}
// 로그인 토큰이 만료/위조된 경우
export class ToolAuthError extends Error {}

export async function executeTool(
  convex: ConvexHttpClient,
  name: string,
  rawArgs: unknown,
): Promise<string> {
  // 등록되지 않은 도구는 실행하지 않습니다. (임의 이름 호출 방지: __proto__ 등)
  const handler = Object.prototype.hasOwnProperty.call(toolHandlers, name)
    ? toolHandlers[name]
    : undefined;
  if (!handler) throw new UnknownToolError(name);

  // "실행 중" 활동 기록 (이 호출이 실패하면 토큰이 만료된 것)
  let activityId;
  try {
    activityId = await convex.mutation(api.activities.log, {
      actionType: name,
      description: "실행 중...",
      status: "pending",
    });
  } catch {
    throw new ToolAuthError();
  }

  try {
    const result = await handler(convex, rawArgs);
    await convex.mutation(api.activities.update, {
      id: activityId,
      actionType: name,
      description: result.summary,
      status: result.ok ? "success" : "error",
    });
    return JSON.stringify(result.data);
  } catch (err) {
    // 입력 오류는 AI가 이해할 수 있게 메시지를 전달, 그 외 오류는 상세 내용을 숨깁니다.
    const message =
      err instanceof ToolInputError ? err.message : "도구 실행 중 오류가 발생했습니다.";
    if (!(err instanceof ToolInputError)) console.error(`도구 실행 오류 (${name}):`, err);
    await convex
      .mutation(api.activities.update, {
        id: activityId,
        actionType: name,
        description: `실패: ${message}`,
        status: "error",
      })
      .catch(() => undefined);
    return JSON.stringify({ ok: false, error: message });
  }
}
