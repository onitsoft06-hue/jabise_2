// /api/composio/* 라우트들이 함께 쓰는 공통 처리: 로그인 확인 → Composio 앱 검증 → 실행 → 오류 변환
import { NextResponse } from "next/server";
import type { ConvexHttpClient } from "convex/browser";
import type { Id } from "../../../convex/_generated/dataModel";
import { getAuthedConvex } from "./convexAuth";
import { getVerifiedUser } from "./integrations";
import {
  ComposioNotConfiguredError,
  ComposioPermissionError,
  resolveComposioToolkit,
  type ComposioToolkitInfo,
} from "./composio";

type Handler = (ctx: {
  convex: ConvexHttpClient;
  userId: Id<"users">;
  app: string;
  toolkit: ComposioToolkitInfo;
}) => Promise<unknown>;

export async function handleIntegrationRoute(req: Request, handler: Handler): Promise<NextResponse> {
  // 1) 로그인 확인
  const convex = getAuthedConvex(req);
  if (!convex) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  const user = await getVerifiedUser(convex);
  if (!user) return NextResponse.json({ error: "인증이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 });

  // 2) 입력 검증 및 Composio 실제 앱 조회 (고정 11개 제한 없이 실제 존재하는 모든 Composio 앱 허용)
  let rawApp: unknown;
  try {
    rawApp = ((await req.json()) as { app?: unknown }).app;
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (typeof rawApp !== "string" || rawApp.trim().length === 0 || rawApp.length > 80) {
    return NextResponse.json({ error: "앱 이름이 올바르지 않습니다." }, { status: 400 });
  }

  // 3) 실행
  try {
    const toolkit = await resolveComposioToolkit(rawApp);
    if (!toolkit) {
      return NextResponse.json({ error: `'${rawApp}' 앱을 찾을 수 없습니다.` }, { status: 400 });
    }
    const result = await handler({ convex, userId: user.userId, app: toolkit.slug, toolkit });
    return NextResponse.json(result ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ComposioNotConfiguredError) {
      return NextResponse.json({ error: "서버에 Composio 설정이 없습니다." }, { status: 503 });
    }
    if (err instanceof ComposioPermissionError) {
      return NextResponse.json(
        { error: "Composio API 키의 권한이 부족합니다. 키 권한(세션/연결 쓰기)을 확인해 주세요." },
        { status: 502 },
      );
    }
    console.error("연동 API 오류:", err);
    return NextResponse.json({ error: "연동 처리 중 오류가 발생했습니다." }, { status: 500 });
  }
}
