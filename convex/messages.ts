// 대화 기록(Transcript) 관련 Convex 함수 모음
// 대화 내용(content)은 개인정보가 될 수 있으므로 저장 전에 서버에서 암호화합니다.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";
import { decryptText, encryptText } from "./lib/crypto";

// 최근 대화 100개 (오래된 것 → 최신 순서로 반환, 복호화된 내용)
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(100);
    rows.reverse(); // 화면에는 위에서 아래로 시간순으로 보여주기 위해 뒤집습니다.

    return await Promise.all(
      rows.map(async (row) => {
        let content: string;
        try {
          content = await decryptText(row.content, userId);
        } catch {
          content = "(복호화할 수 없는 메시지)";
        }
        return { _id: row._id, role: row.role, content, timestamp: row.timestamp };
      }),
    );
  },
});

// 대화 한 줄 저장
export const add = mutation({
  args: {
    role: v.union(v.literal("user"), v.literal("assistant"), v.literal("system")),
    content: v.string(),
    // 말한 순서를 유지하기 위해 클라이언트가 "발화 시각"을 보낼 수 있습니다.
    timestamp: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const content = args.content.trim();
    if (content.length === 0) return null; // 빈 내용은 저장하지 않음
    if (content.length > 8000) throw new Error("메시지가 너무 깁니다.");

    // 시각 위조 방지: 미래 시각 불가, 24시간보다 오래된 시각 불가
    const now = Date.now();
    const timestamp = Math.min(Math.max(args.timestamp ?? now, now - 24 * 60 * 60 * 1000), now);

    return await ctx.db.insert("messages", {
      userId,
      role: args.role,
      content: await encryptText(content, userId), // 저장 전 암호화
      timestamp,
    });
  },
});

// 내 대화 기록 전체 삭제 (한 번에 최대 500개 → 더 있으면 hasMore=true 이므로 다시 호출)
export const clear = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(500);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length, hasMore: rows.length === 500 };
  },
});

