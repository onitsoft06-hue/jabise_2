// 사용자 관련 Convex 함수 모음
import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { components } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";

// 회원가입이 성공하면 인증 시스템이 자동으로 호출하는 "내부 전용" 함수입니다.
// (internalMutation: 브라우저에서 직접 호출할 수 없어 안전합니다.)
export const createUserPassword = internalMutation({
  args: {
    method: v.object({
      name: v.literal("usernamePassword"),
      profile: v.any(),
    }),
  },
  returns: v.id("users"),
  handler: async (ctx) => {
    // 새 사용자 레코드를 만들고 id를 돌려줍니다.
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
    // createdAt(가입 시각)도 함께 돌려줍니다. (Supabase 사용자 현황에 기록하기 위해)
    return { userId, username, createdAt: user?.createdAt ?? null };
  },
});

