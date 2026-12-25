// 장기 기억(Memory) 관련 Convex 함수 모음
// value는 DB에 저장되기 전에 서버에서 암호화되고, 조회할 때 복호화됩니다.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";
import { decryptText, encryptText } from "./lib/crypto";

const categoryValidator = v.union(
  v.literal("preference"),
  v.literal("profile"),
  v.literal("fact"),
);

// 내 기억 전체 (복호화된 값). 최근 수정순.
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(200);

    return await Promise.all(
      rows.map(async (row) => {
        let value: string;
        try {
          value = await decryptText(row.value, userId);
        } catch {
          value = "(복호화할 수 없는 값)";
        }
        return {
          _id: row._id,
          category: row.category,
          key: row.key,
          value,
          updatedAt: row.updatedAt,
        };
      }),
    );
  },
});

// 기억 저장/수정 (같은 key가 있으면 덮어씁니다 = save + update)
export const upsert = mutation({
  args: { category: categoryValidator, key: v.string(), value: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const key = args.key.trim();
    const value = args.value.trim();
    if (key.length === 0 || key.length > 100) throw new Error("키는 1~100자여야 합니다.");
    if (value.length === 0 || value.length > 2000) throw new Error("값은 1~2000자여야 합니다.");

    const encrypted = await encryptText(value, userId); // 저장 전 암호화
    const existing = await ctx.db
      .query("memories")
      .withIndex("by_user_key", (q) => q.eq("userId", userId).eq("key", key))
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        category: args.category,
        value: encrypted,
        updatedAt: Date.now(),
      });
      return { id: existing._id, created: false };
    }
    const id = await ctx.db.insert("memories", {
      userId,
      category: args.category,
      key,
      value: encrypted,
      updatedAt: Date.now(),
    });
    return { id, created: true };
  },
});

// 기억 삭제 (id 기준)
export const remove = mutation({
  args: { id: v.id("memories") },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get(args.id);
    if (!row || row.userId !== userId) throw new Error("기억을 찾을 수 없습니다.");
    await ctx.db.delete(args.id);
  },
});

// 기억 삭제 (key 기준) — 4단계에서 Jarvis 도구가 사용합니다.
export const removeByKey = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db
      .query("memories")
      .withIndex("by_user_key", (q) => q.eq("userId", userId).eq("key", args.key.trim()))
      .unique();
    if (!row) return { deleted: false };
    await ctx.db.delete(row._id);
    return { deleted: true };
  },
});

