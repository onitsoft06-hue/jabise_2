// POST /api/supabase/sync-login
// 로그인한 사용자의 현황(아이디/가입일/마지막 로그인)을 Supabase `app_users` 표에 기록합니다.
//  - 사용자 정보는 클라이언트가 보낸 값이 아니라, "서버가 Convex에서 직접 확인한 값"만 사용합니다.
//  - 비밀번호는 다루지 않습니다.
import { NextResponse } from "next/server";
import { api } from "../../../../../convex/_generated/api";
import { getAuthedConvex } from "@/lib/server/convexAuth";
import { getSupabaseConfig, recordLogin } from "@/lib/server/supabase";

export async function POST(req: Request) {
  // 1) 로그인 확인
  const convex = getAuthedConvex(req);
  if (!convex) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  // 2) Convex가 검증한 "내 정보" 가져오기 (토큰이 위조/만료됐으면 여기서 실패)
  let viewer;
  try {
    viewer = await convex.query(api.users.viewer, {});
  } catch {
    return NextResponse.json({ error: "인증이 만료되었습니다." }, { status: 401 });
  }
  if (!viewer || !viewer.username) {
    return NextResponse.json({ error: "사용자 정보를 찾을 수 없습니다." }, { status: 401 });
  }

  // 3) Supabase 설정 확인
  const config = getSupabaseConfig();
  if (!config) {
    // 어떤 설정이 빠졌는지는 서버 로그에만 남기고, 클라이언트에는 일반적인 메시지만 보냅니다.
    console.warn("Supabase 연동 건너뜀: SUPABASE_URL(https://...) 또는 SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다.");
    return NextResponse.json({ error: "Supabase 연동이 설정되지 않았습니다." }, { status: 503 });
  }

  // 4) Supabase에 기록
  try {
    await recordLogin(config, {
      convexUserId: viewer.userId,
      username: viewer.username,
      createdAt: viewer.createdAt,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    // 상세 원인은 서버 로그에만 남깁니다.
    console.error("Supabase 로그인 기록 실패:", err);
    return NextResponse.json({ error: "Supabase 기록에 실패했습니다." }, { status: 502 });
  }
}

