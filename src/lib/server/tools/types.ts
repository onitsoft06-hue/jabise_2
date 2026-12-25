// 도구 실행 결과의 공통 형식
import type { ConvexHttpClient } from "convex/browser";

export interface ToolResult {
  // 성공 여부
  ok: boolean;
  // System Activity Feed에 표시할 한국어 요약 (※ 기억의 "값" 같은 민감 내용은 넣지 않습니다)
  summary: string;
  // OpenAI에게 돌려줄 데이터 (function_call_output)
  data: Record<string, unknown>;
}

// 모든 도구 실행 함수가 따르는 형식:
// "로그인 사용자 권한의 Convex 클라이언트"와 "모델이 보낸 인자"를 받아 결과를 돌려줍니다.
export type ToolHandler = (convex: ConvexHttpClient, rawArgs: unknown) => Promise<ToolResult>;

// 인자가 잘못됐을 때 사용하는 에러 (모델이 알아듣고 다시 시도할 수 있게 메시지를 돌려줌)
export class ToolInputError extends Error {}

