// /api/composio/* 라우트들이 함께 쓰는 공통 처리: 로그인 확인 → 입력 검증 → 실행 → 오류 변환
import { NextResponse } from "next/server";
import type { ConvexHttpClient } from "convex/browser";
import type { Id } from "../../../convex/_generated/dataModel";
import { getAuthedConvex } from "./convexAuth";
import { getVerifiedUser } from "./integrations";
import { ComposioNotConfiguredError, ComposioPermissionError } from "./composio";
import { isSupportedApp } from "../integrations/catalog";

type Handler = (ctx: { convex: ConvexHttpClient; userId: Id<"users">; app: string }) => Promise<unknown>;

export async function handleIntegrationRoute(req: Request, handler: Handler): Promise<NextResponse> {
  // 1) 로그인 확인
  const convex = getAuthedConvex(req);
  if (!convex) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  const user = await getVerifiedUser(convex);
  if (!user) return NextResponse.json({ error: "인증이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 });

  // 2) 입력 검증: 허용 목록에 있는 앱만
  let app: unknown;
  try {
    app = ((await req.json()) as { app?: unknown }).app;
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (!isSupportedApp(app)) {
    return NextResponse.json({ error: "지원하지 않는 앱입니다." }, { status: 400 });
  }

  // 3) 실행
  try {
    const result = await handler({ convex, userId: user.userId, app });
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
