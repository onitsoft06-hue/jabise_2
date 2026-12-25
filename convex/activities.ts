// 시스템 활동 로그(Activity Feed) 관련 Convex 함수 모음
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";

// 최근 활동 50개 (최신순)
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await ctx.db
      .query("activities")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(50);
  },
});

// 활동 상태 업데이트: "실행 중(pending)"으로 남긴 기록을 "성공/실패"로 바꿉니다.
// (본인이 만든 기록만 수정할 수 있습니다)
export const update = mutation({
  args: {
    id: v.id("activities"),
    actionType: v.string(),
    description: v.string(),
    status: v.union(v.literal("success"), v.literal("error"), v.literal("pending")),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get(args.id);
    if (!row || row.userId !== userId) throw new Error("활동 기록을 찾을 수 없습니다.");
    await ctx.db.patch(args.id, {
      actionType: args.actionType.slice(0, 100),
      description: args.description.slice(0, 500),
      status: args.status,
    });
  },
});

// 활동 기록 추가 (본인 계정에만 기록됩니다)
export const log = mutation({
  args: {
    actionType: v.string(),
    description: v.string(),
    status: v.union(v.literal("success"), v.literal("error"), v.literal("pending")),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await ctx.db.insert("activities", {
      userId,
      actionType: args.actionType.slice(0, 100),
      description: args.description.slice(0, 500),
      status: args.status,
      timestamp: Date.now(),
    });
  },
});

