// 서버(Route Handler)에서 "로그인한 사용자"를 확인하는 도구입니다.
// 브라우저가 보낸 Convex 액세스 토큰(Authorization: Bearer ...)으로 Convex에 접속하면,
// Convex가 토큰 서명을 직접 검증하므로 클라이언트가 userId를 위조할 수 없습니다.
import { ConvexHttpClient } from "convex/browser";

// 요청 헤더에서 토큰을 꺼내 "그 사용자 권한으로 동작하는" Convex 클라이언트를 만듭니다.
// 토큰이 없으면 null을 돌려줍니다.
export function getAuthedConvex(req: Request): ConvexHttpClient | null {
  const header = req.headers.get("authorization");
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  if (token.length === 0) return null;

  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) throw new Error("NEXT_PUBLIC_CONVEX_URL이 설정되지 않았습니다.");

  const client = new ConvexHttpClient(url);
  client.setAuth(token);
  return client;
}

