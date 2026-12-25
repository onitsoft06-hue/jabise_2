// POST /api/composio/search  { query }  → Composio의 1,000+ 앱 중에서 키워드로 앱과 공식 로고 URL을 검색합니다.
import { NextResponse } from "next/server";
import { getAuthedConvex } from "@/lib/server/convexAuth";
import { getVerifiedUser } from "@/lib/server/integrations";
import {
  ComposioNotConfiguredError,
  ComposioPermissionError,
  searchComposioToolkits,
} from "@/lib/server/composio";

export async function POST(req: Request) {
  const convex = getAuthedConvex(req);
  if (!convex) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  const user = await getVerifiedUser(convex);
  if (!user) return NextResponse.json({ error: "인증이 만료되었습니다." }, { status: 401 });

  let query = "";
  try {
    const body = (await req.json()) as { query?: unknown };
    if (typeof body.query === "string") query = body.query.trim().slice(0, 80);
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }

  try {
    const apps = await searchComposioToolkits(query, 12);
    return NextResponse.json({ ok: true, apps }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ComposioNotConfiguredError) {
      return NextResponse.json({ error: "서버에 Composio 설정이 없습니다." }, { status: 503 });
    }
    if (err instanceof ComposioPermissionError) {
      return NextResponse.json({ error: "Composio API 키 권한이 부족합니다." }, { status: 502 });
    }
    console.error("앱 검색 API 오류:", err);
    return NextResponse.json({ error: "앱 목록을 검색하지 못했습니다." }, { status: 500 });
  }
}
