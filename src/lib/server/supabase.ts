// Supabase에 접속하는 "서버 전용" 도구입니다. (서비스 키는 브라우저로 절대 나가지 않습니다)
// supabase-js 패키지 없이 PostgREST(REST API)를 fetch로 직접 호출합니다.

export interface SupabaseConfig {
  url: string;
  key: string;
}

// 환경변수에서 Supabase 설정을 읽습니다. 설정이 없거나 잘못되면 null.
export function getSupabaseConfig(): SupabaseConfig | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  // https 주소만 허용 (평문 통신으로 서비스 키가 노출되는 것을 방지)
  if (!url.startsWith("https://")) return null;
  return { url, key };
}

// 로그인(접속) 기록 → Supabase의 record_login 함수 호출
export async function recordLogin(
  config: SupabaseConfig,
  user: { convexUserId: string; username: string; createdAt: number | null },
): Promise<void> {
  // 새형식 키(sb_secret_...)는 apikey 헤더만, 예전 JWT 형식 키(eyJ...)는 Authorization도 함께 보냅니다.
  const headers: Record<string, string> = {
    apikey: config.key,
    "Content-Type": "application/json",
  };
  if (config.key.startsWith("eyJ")) headers.Authorization = `Bearer ${config.key}`;

  const res = await fetch(`${config.url}/rest/v1/rpc/record_login`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      p_convex_user_id: user.convexUserId,
      p_username: user.username,
      p_created_at: user.createdAt ? new Date(user.createdAt).toISOString() : null,
    }),
    // 오래 걸리면 포기 (로그인 화면이 막히지 않도록)
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Supabase record_login 실패 (${res.status}): ${detail}`);
  }
}

