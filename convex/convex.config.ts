// Convex 앱 설정 파일: 인증에 필요한 "컴포넌트(부품)"들을 등록합니다.
import { defineApp } from "convex/server";
// 1) 핵심 인증 컴포넌트 (세션/토큰 관리)
import auth from "@convex-dev/auth/convex.config.js";
// 2) 비밀번호 컴포넌트 (비밀번호를 해시(암호화)해서 안전하게 저장/검증)
import authPassword from "@convex-dev/auth/components/password/convex.config.js";
// 3) 아이디(username) 컴포넌트 (아이디 ↔ 사용자 매핑, 중복 방지)
import authUsername from "@convex-dev/auth/components/username/convex.config.js";

const app = defineApp();
app.use(auth);
app.use(authPassword);
app.use(authUsername);

export default app;

