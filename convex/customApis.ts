// 사용자가 직접 등록한 외부 사이트 도메인 & API 키 암호화 금고 (Convex 함수 모음)
//  - API 키는 저장 즉시 AES-256-GCM(userId 바인딩)으로 암호화됩니다.
//  - 브라우저 조회(list)에는 암호문이나 원문 키가 절대 내려가지 않고 마스킹된 힌트(••••1234)만 전달됩니다.
//  - 실제 복호화(getDecryptedForServer)는 오직 서버 비밀값(INTEGRATION_SYNC_SECRET)을 가진 Next.js 서버만 호출할 수 있습니다.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";
import { decryptText, encryptText } from "./lib/crypto";

const MAX_CUSTOM_APIS = 40;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function makeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9가-힣_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 40) || `site_${Date.now().toString(36)}`;
}

function maskKeyHint(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 4) return "••••";
  return `••••${trimmed.slice(-4)}`;
}

function validateBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed.startsWith("https://") || trimmed.length > 300) {
    throw new Error("보안을 위해 사이트 도메인은 https:// 로 시작하는 주소만 등록할 수 있습니다.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("올바른 사이트 도메인 URL 형식이 아닙니다.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)
  ) {
    throw new Error("로컬 또는 내부망 주소는 등록할 수 없습니다.");
  }
  // origin + 선택적 기본 경로(쿼리/해시 제외)만 깔끔하게 유지
  const cleanPath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

// 1) 내 커스텀 사이트/API 목록 조회 (비밀키 원문·암호문 제외!)
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("customApis")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .collect();

    return rows.map((r) => ({
      _id: r._id,
      slug: r.slug,
      name: r.name,
      baseUrl: r.baseUrl,
      authType: r.authType,
      authHeaderName: r.authHeaderName ?? null,
      hasApiKey: Boolean(r.encryptedApiKey),
      keyHint: r.keyHint ?? null,
      description: r.description ?? "",
      updatedAt: r.updatedAt,
    }));
  },
});

// 2) 커스텀 사이트 & API 키 등록 또는 수정 (API 키는 즉시 AES-256-GCM 암호화 저장)
export const upsert = mutation({
  args: {
    slug: v.optional(v.string()),
    name: v.string(),
    baseUrl: v.string(),
    authType: v.union(
      v.literal("bearer"),
      v.literal("header"),
      v.literal("query"),
      v.literal("none"),
    ),
    authHeaderName: v.optional(v.string()),
    apiKey: v.optional(v.string()),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const name = args.name.trim();
    if (!name || name.length > 80) throw new Error("사이트 이름은 1~80자 사이로 입력해 주세요.");

    const baseUrl = validateBaseUrl(args.baseUrl);
    const slug = makeSlug(args.slug?.trim() || name);
    const headerName = args.authHeaderName?.trim().slice(0, 60) || undefined;
    if (headerName && !/^[A-Za-z0-9_-]{1,60}$/.test(headerName)) {
      throw new Error("헤더/쿼리 파라미터 이름에는 영문, 숫자, 하이픈(-), 언더바(_)만 사용할 수 있습니다.");
    }
    const description = args.description?.trim().slice(0, 1000) || undefined;

    const existing = await ctx.db
      .query("customApis")
      .withIndex("by_user_slug", (q) => q.eq("userId", userId).eq("slug", slug))
      .unique();

    if (!existing) {
      const currentCount = (
        await ctx.db
          .query("customApis")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect()
      ).length;
      if (currentCount >= MAX_CUSTOM_APIS) {
        throw new Error(`커스텀 사이트는 최대 ${MAX_CUSTOM_APIS}개까지 등록할 수 있습니다.`);
      }
    }

    const rawKey = args.apiKey?.trim();
    if (rawKey && rawKey.length > 4000) throw new Error("API 키 길이가 너무 깁니다.");

    let encryptedApiKey = existing?.encryptedApiKey;
    let keyHint = existing?.keyHint;

    if (args.authType === "none") {
      encryptedApiKey = undefined;
      keyHint = undefined;
    } else if (rawKey && rawKey.length > 0) {
      encryptedApiKey = await encryptText(rawKey, userId);
      keyHint = maskKeyHint(rawKey);
    } else if (!existing?.encryptedApiKey) {
      throw new Error("인증 방식이 '키 없음'이 아닌 경우 API 키를 입력해 주세요.");
    }

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        name,
        baseUrl,
        authType: args.authType,
        authHeaderName: headerName,
        encryptedApiKey,
        keyHint,
        description,
        updatedAt: now,
      });
      return { slug, action: "updated" as const };
    }

    await ctx.db.insert("customApis", {
      userId,
      slug,
      name,
      baseUrl,
      authType: args.authType,
      authHeaderName: headerName,
      encryptedApiKey,
      keyHint,
      description,
      updatedAt: now,
    });
    return { slug, action: "created" as const };
  },
});

// 3) 커스텀 사이트 삭제
export const remove = mutation({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db
      .query("customApis")
      .withIndex("by_user_slug", (q) => q.eq("userId", userId).eq("slug", args.slug))
      .unique();
    if (!existing) return { removed: false };
    await ctx.db.delete(existing._id);
    return { removed: true };
  },
});

// 4) 서버 전용: Next.js API 프록시가 실제 외부 도메인을 호출할 때만 API 키를 복호화해 가져갑니다.
//    브라우저에는 INTEGRATION_SYNC_SECRET 이 없으므로 외부에서 절대 호출할 수 없습니다.
export const getDecryptedForServer = query({
  args: {
    secret: v.string(),
    userId: v.id("users"),
    slug: v.string(),
  },
  handler: async (ctx, args) => {
    const expected = process.env.INTEGRATION_SYNC_SECRET;
    if (!expected || expected.length < 32 || !safeEqual(args.secret, expected)) {
      throw new Error("권한이 없습니다.");
    }
    const row = await ctx.db
      .query("customApis")
      .withIndex("by_user_slug", (q) => q.eq("userId", args.userId).eq("slug", args.slug))
      .unique();
    if (!row) return null;

    let apiKey: string | null = null;
    if (row.encryptedApiKey) {
      apiKey = await decryptText(row.encryptedApiKey, args.userId);
    }

    return {
      slug: row.slug,
      name: row.name,
      baseUrl: row.baseUrl,
      authType: row.authType,
      authHeaderName: row.authHeaderName ?? null,
      apiKey,
      description: row.description ?? "",
    };
  },
});
