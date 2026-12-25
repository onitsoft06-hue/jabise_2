// 사용자 관련 Convex 함수 모음
import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { components } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";

// 회원가입 콜백 (2중 안전장치: 서버 환경변수 ALLOW_SIGNUP="true" 가 아니면 DB 레벨에서도 계정 생성을 거부합니다.)
export const createUserPassword = internalMutation({
  args: {
    method: v.object({
      name: v.literal("usernamePassword"),
      profile: v.any(),
    }),
  },
  returns: v.id("users"),
  handler: async (ctx) => {
    if (process.env.ALLOW_SIGNUP !== "true") {
      throw new Error("개인 전용 시스템입니다. 신규 회원가입이 차단되어 있습니다.");
    }
    return await ctx.db.insert("users", { createdAt: Date.now() });
  },
});

// 현재 로그인한 사용자 정보를 조회하는 쿼리입니다. (로그인 안 했으면 null)
export const viewer = query({
  args: {},
  handler: async (ctx) => {
    // 토큰에서 "서버가 직접 검증한" 사용자 id를 꺼냅니다. (클라이언트가 보낸 값은 믿지 않음)
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    const username = await ctx.runQuery(
      components.authUsername.public.getUsername,
      { userId },
    );
    return { userId, username, createdAt: user?.createdAt ?? null };
  },
});
