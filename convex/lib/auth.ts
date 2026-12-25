// 모든 Convex 함수가 공통으로 쓰는 "로그인 사용자 확인" 도구입니다.
import { getAuthUserId } from "@convex-dev/auth/server";
import type { QueryCtx, MutationCtx } from "../_generated/server";

// 로그인한 사용자의 id를 돌려주고, 로그인하지 않았다면 에러를 던집니다.
// userId는 항상 "서버가 검증한 토큰"에서 나오므로 클라이언트가 위조할 수 없습니다.
export async function requireUserId(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new Error("로그인이 필요합니다.");
  }
  return userId;
}

