// 인증(로그인/로그아웃/비밀번호 변경) 백엔드 함수를 만드는 파일입니다.
// [개인 전용 보안 잠금] 외부인이 임의로 새 계정을 만들지 못하도록 signUpWithUsernamePassword 는 외부에 공개(export)하지 않습니다.
import { components, internal } from "./_generated/api";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { setupUsernamePassword } from "@convex-dev/auth/methods/username-password/server";

// 핵심 인증 기능 준비 (로그인 토큰 유효 시간 5분)
const auth = setupConvexAuth({ component: components.auth, accessTokenTtlSeconds: 300 });

// 로그아웃 / 세션 갱신 / 로그인 여부 확인 함수를 외부(클라이언트)에 공개
export const { signOut, refreshSession, isAuthenticated } = auth;

// 아이디 + 비밀번호 방식의 "로그인"과 "비밀번호 변경"만 외부에 공개 (신규 회원가입 API 원천 비공개)
export const {
  signInWithUsernamePassword,
  changePassword,
} = setupUsernamePassword(auth, {
  component: components.authPassword,
  usernameComponent: components.authUsername,
}).attachUserCallbacks({
  createUser: internal.users.createUserPassword,
});
