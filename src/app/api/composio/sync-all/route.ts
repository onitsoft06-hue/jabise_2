// POST /api/composio/sync-all
// 사용자가 Composio에서 연결해 둔 모든 활성(ACTIVE) 앱을 한 번에 조회하여 Integrations Dock에 공식 로고와 함께 동기화합니다.
import { NextResponse } from "next/server";
import { getAuthedConvex } from "@/lib/server/convexAuth";
import { ComposioNotConfiguredError, ComposioPermissionError } from "@/lib/server/composio";
import { getVerifiedUser, syncAllActiveIntegrations } from "@/lib/server/integrations";

export async function POST(req: Request) {
  const convex = getAuthedConvex(req);
  if (!convex) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }
  const user = await getVerifiedUser(convex);
  if (!user) {
    return NextResponse.json({ error: "인증이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 });
  }

  try {
    const { connectedSlugs } = await syncAllActiveIntegrations(convex, user.userId);
    return NextResponse.json(
      { ok: true, count: connectedSlugs.length, connectedSlugs },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof ComposioNotConfiguredError) {
      return NextResponse.json(
        { error: "서버에 COMPOSIO_API_KEY가 설정되지 않았습니다." },
        { status: 503 },
      );
    }
    if (err instanceof ComposioPermissionError) {
      return NextResponse.json(
        { error: "COMPOSIO_API_KEY 권한이 부족합니다." },
        { status: 502 },
      );
    }
    console.error("/api/composio/sync-all 실패:", err);
    return NextResponse.json({ error: "연결 상태 일괄 동기화에 실패했습니다." }, { status: 502 });
  }
}
