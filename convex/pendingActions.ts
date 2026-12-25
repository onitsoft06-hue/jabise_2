// 확인 대기 작업(Pending Actions) Convex 함수 모음
// 되돌릴 수 없는 작업(예: 메일 발송)을 "초안 → 사용자 확인 → 실행" 2단계로 강제하기 위한 저장소입니다.
//  - 내용(payload)은 암호화되어 저장됩니다.
//  - 10분이 지나면 만료되고, 한 번 실행되면 다시 쓸 수 없습니다. (중복 발송 방지)
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";
import { decryptText, encryptText } from "./lib/crypto";

const TTL_MS = 10 * 60 * 1000; // 확인 유효 시간: 10분
const MAX_ACTIVE = 20; // 사용자당 동시에 대기할 수 있는 작업 수

// 초안 저장
export const create = mutation({
  args: { kind: v.string(), summary: v.string(), payload: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    if (args.kind.length > 50 || args.summary.length > 500 || args.payload.length > 20000) {
      throw new Error("작업 내용이 너무 깁니다.");
    }
    const now = Date.now();

    // 만료/사용된 작업 정리 + 동시 대기 개수 제한
    const rows = await ctx.db
      .query("pendingActions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(100);
    let active = 0;
    for (const row of rows) {
      if (row.expiresAt < now || row.usedAt !== undefined) await ctx.db.delete(row._id);
      else active++;
    }
    if (active >= MAX_ACTIVE) throw new Error("확인 대기 중인 작업이 너무 많습니다.");

    return await ctx.db.insert("pendingActions", {
      userId,
      kind: args.kind,
      summary: args.summary,
      payload: await encryptText(args.payload, userId),
      createdAt: now,
      expiresAt: now + TTL_MS,
    });
  },
});

// 초안 조회 (내 것만, 복호화된 내용 포함)
export const get = query({
  args: { id: v.id("pendingActions") },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get(args.id);
    if (!row || row.userId !== userId) return null; // 남의 것은 "없는 것"처럼 처리
    let payload: string;
    try {
      payload = await decryptText(row.payload, userId);
    } catch {
      return null;
    }
    return {
      kind: row.kind,
      summary: row.summary,
      payload,
      createdAt: row.createdAt,
      expired: row.expiresAt < Date.now(),
      used: row.usedAt !== undefined,
    };
  },
});

// 실행 권한 "선점": 아직 안 쓰였고 만료 전이면 사용 처리하고 true. (두 번 실행 방지)
export const claim = mutation({
  args: { id: v.id("pendingActions") },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get(args.id);
    if (!row || row.userId !== userId) return false;
    if (row.usedAt !== undefined || row.expiresAt < Date.now()) return false;
    await ctx.db.patch(args.id, { usedAt: Date.now() });
    return true;
  },
});
