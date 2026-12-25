// Convex 서버가 "어떤 로그인 토큰(JWT)을 믿을지" 알려주는 설정 파일입니다.
import type { AuthConfig } from "convex/server";
import { convexAuthProvider } from "@convex-dev/auth/server";

export default {
  providers: [convexAuthProvider()],
} satisfies AuthConfig;

