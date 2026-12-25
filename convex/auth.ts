// 인증(회원가입/로그인/로그아웃) 백엔드 함수를 만드는 파일입니다.
import { components, internal } from "./_generated/api";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { setupUsernamePassword } from "@convex-dev/auth/methods/username-password/server";

// 핵심 인증 기능 준비
// accessTokenTtlSeconds: 로그인 토큰의 유효 시간(기본 60초 → 5분).
//  AI 답변을 기다리는 동안(도구 실행 포함) 토큰이 만료되어 요청이 실패하는 것을 막기 위해 늘렸습니다.
//  (토큰은 브라우저가 자동으로 갱신하며, 로그아웃/세션 폐기는 서버에서 즉시 반영됩니다)
const auth = setupConvexAuth({ component: components.auth, accessTokenTtlSeconds: 300 });

// 로그아웃 / 세션 갱신 / 로그인 여부 확인 함수를 외부(클라이언트)에 공개
export const { signOut, refreshSession, isAuthenticated } = auth;

// 아이디 + 비밀번호 방식의 회원가입/로그인/비밀번호 변경 함수를 공개
// - 비밀번호는 평문으로 저장되지 않고 해시되어 password 컴포넌트에만 저장됩니다.
// - 회원가입 시 아래 createUser 콜백(users.createUserPassword)이 호출됩니다.
export const {
  signUpWithUsernamePassword,
  signInWithUsernamePassword,
  changePassword,
} = setupUsernamePassword(auth, {
  component: components.authPassword,
  usernameComponent: components.authUsername,
}).attachUserCallbacks({
  createUser: internal.users.createUserPassword,
});

