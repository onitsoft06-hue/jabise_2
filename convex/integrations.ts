// 외부 서비스 연동 상태 관련 Convex 함수 모음
//  - list: 내 연동 상태 조회 (화면이 실시간 구독)
//  - serverSync: "서버만" 상태를 바꿀 수 있는 함수 (비밀값 필요) → 브라우저가 "연결됨"을 위조하지 못하게 함
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";

// 내 연동 상태 목록
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await ctx.db
      .query("integrations")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
  },
});

// 문자열 비교 시 시간 차이로 비밀값을 추측하지 못하도록 하는 안전한 비교
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 서버 전용: 연동 상태를 기록합니다. (Next 서버가 Composio에서 직접 확인한 결과만 기록)
// 호출하려면 Convex 환경변수 INTEGRATION_SYNC_SECRET 과 같은 비밀값이 필요합니다.
export const serverSync = mutation({
  args: {
    secret: v.string(),
    userId: v.id("users"),
    appName: v.string(),
    displayName: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    status: v.union(v.literal("disconnected"), v.literal("pending"), v.literal("connected")),
    connectionId: v.optional(v.string()),
    authUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const expected = process.env.INTEGRATION_SYNC_SECRET;
    if (!expected || expected.length < 32) throw new Error("서버 설정 오류");
    if (!safeEqual(args.secret, expected)) throw new Error("권한이 없습니다.");

    // 입력 검증
    if (!/^[a-z0-9_]{1,60}$/.test(args.appName)) throw new Error("앱 이름이 올바르지 않습니다.");
    if (args.displayName !== undefined && (args.displayName.length === 0 || args.displayName.length > 100)) {
      throw new Error("표시 이름 형식이 올바르지 않습니다.");
    }
    if (args.logoUrl !== undefined && (!args.logoUrl.startsWith("https://") || args.logoUrl.length > 500)) {
      throw new Error("로고 주소 형식이 올바르지 않습니다.");
    }
    if (args.authUrl !== undefined) {
      if (args.status !== "pending") throw new Error("authUrl은 pending 상태에서만 저장할 수 있습니다.");
      if (!args.authUrl.startsWith("https://") || args.authUrl.length > 2000) {
        throw new Error("authUrl 형식이 올바르지 않습니다.");
      }
    }
    if (args.connectionId !== undefined && args.connectionId.length > 200) {
      throw new Error("connectionId 형식이 올바르지 않습니다.");
    }
    if ((await ctx.db.get(args.userId)) === null) throw new Error("사용자를 찾을 수 없습니다.");

    const existing = await ctx.db
      .query("integrations")
      .withIndex("by_user_app", (q) => q.eq("userId", args.userId).eq("appName", args.appName))
      .unique();

    // connected/disconnected 에서는 임시 로그인 링크를 항상 지우고, 이름과 로고는 새로 주어진 값 또는 기존 값을 유지합니다.
    const patch = {
      status: args.status,
      displayName: args.displayName ?? existing?.displayName,
      logoUrl: args.logoUrl ?? existing?.logoUrl,
      connectionId: args.status === "connected" ? args.connectionId : undefined,
      authUrl: args.status === "pending" ? args.authUrl : undefined,
      updatedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("integrations", { userId: args.userId, appName: args.appName, ...patch });
    }
    return null;
  },
});
