// 할 일(To-Do) 관련 Convex 함수 모음
// 모든 함수는 "로그인한 사용자의 데이터"만 읽고/쓸 수 있습니다.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";

// 내 할 일 목록 (최신순). useQuery로 구독하면 변경 시 모든 탭에 즉시 반영됩니다.
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await ctx.db
      .query("todos")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(200);
  },
});

// 할 일 추가
export const add = mutation({
  args: { title: v.string(), dueDate: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const title = args.title.trim();
    if (title.length === 0 || title.length > 200) {
      throw new Error("할 일 제목은 1~200자여야 합니다.");
    }
    const dueDate = args.dueDate?.trim() || undefined;
    if (dueDate !== undefined && dueDate.length > 50) {
      throw new Error("마감일 형식이 올바르지 않습니다.");
    }
    return await ctx.db.insert("todos", {
      userId,
      title,
      dueDate,
      completed: false,
      createdAt: Date.now(),
    });
  },
});

// 완료 여부 변경 (체크/해제)
export const setCompleted = mutation({
  args: { id: v.id("todos"), completed: v.boolean() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const todo = await ctx.db.get(args.id);
    // 남의 할 일이면 "없는 것"처럼 처리해서 존재 여부도 노출하지 않습니다.
    if (!todo || todo.userId !== userId) throw new Error("할 일을 찾을 수 없습니다.");
    await ctx.db.patch(args.id, { completed: args.completed });
  },
});

// 할 일 삭제
export const remove = mutation({
  args: { id: v.id("todos") },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const todo = await ctx.db.get(args.id);
    if (!todo || todo.userId !== userId) throw new Error("할 일을 찾을 수 없습니다.");
    await ctx.db.delete(args.id);
  },
});

