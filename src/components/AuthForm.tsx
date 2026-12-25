"use client";
// 로그인 / 회원가입 폼 컴포넌트
// - 비밀번호가 점(••••)으로만 보여 헷갈리지 않도록 '보기 / 숨기기' 눈 버튼을 제공합니다.
import { FormEvent, useState } from "react";
import {
  useSignInWithUsernamePassword,
  useSignUpWithUsernamePassword,
} from "@convex-dev/auth/methods/username-password/react";
import { api } from "../../convex/_generated/api";

// 서버가 돌려주는 에러 코드를 사용자가 이해할 수 있는 한국어 문구로 바꿉니다.
export function authErrorToMessage(userError: { error: string } & Record<string, unknown>): string {
  switch (userError.error) {
    case "USER_NOT_FOUND":
      return "존재하지 않는 아이디입니다. (이메일 형식으로 가입하셨다면 @gmail.com 까지 입력해 보세요)";
    case "INVALID_CREDENTIALS":
      return "아이디는 존재하지만 비밀번호가 일치하지 않습니다.";
    case "RATE_LIMITED":
      return "시도 횟수가 너무 많습니다. 잠시 후 다시 시도해 주세요.";
    case "USERNAME_TAKEN":
      return "이미 사용 중인 아이디입니다.";
    case "USERNAME_TOO_SHORT":
      return "아이디가 너무 짧습니다.";
    case "USERNAME_TOO_LONG":
      return "아이디가 너무 깁니다.";
    case "USERNAME_HAS_SURROUNDING_WHITESPACE":
      return "아이디 앞뒤에 공백이 있습니다.";
    case "USERNAME_HAS_INVALID_CHARACTERS":
      return "아이디에 사용할 수 없는 문자가 있습니다.";
    case "PASSWORD_TOO_SHORT":
      return "비밀번호는 10자 이상이어야 합니다.";
    case "PASSWORD_TOO_LONG":
      return "비밀번호가 너무 깁니다.";
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "비밀번호 앞뒤에 공백이 있습니다.";
    case "PASSWORD_TOO_COMMON":
      return "너무 흔한 비밀번호입니다. 다른 비밀번호를 사용해 주세요.";
    case "NOT_LOGGED_IN":
      return "로그인 세션이 만료되었습니다. 다시 로그인해 주세요.";
    default:
      return "오류가 발생했습니다. 잠시 후 다시 시도해 주세요. (" + userError.error + ")";
  }
}

export function AuthForm() {
  // "signIn"(로그인) 또는 "signUp"(회원가입) 모드 전환
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // 비밀번호 글자를 눈으로 직접 볼 수 있게 해주는 토글 상태
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { signIn, pending: signInPending } = useSignInWithUsernamePassword(api.auth);
  const { signUp, pending: signUpPending } = useSignUpWithUsernamePassword(api.auth);
  const pending = signInPending || signUpPending;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const credentials = { username: username.trim(), password };
    const result =
      mode === "signIn" ? await signIn(credentials) : await signUp(credentials);
    // 성공("complete")하면 세션이 자동 저장되고 화면이 대시보드로 바뀝니다.
    if (result.status !== "complete") {
      setError(authErrorToMessage(result.userError as { error: string }));
    }
  }

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="glass w-full max-w-sm p-8 shadow-2xl shadow-cyan-500/5">
        <p className="text-center text-xs tracking-[0.35em] text-jarvis-cyan">
          JARVIS CONTROL CENTER
        </p>
        <h1 className="mt-3 text-center text-2xl font-semibold">
          {mode === "signIn" ? "로그인" : "회원가입"}
        </h1>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm text-slate-300">
            아이디
            <input
              id="username"
              name="username"
              type="text"
              autoComplete="username"
              placeholder="아이디를 입력하세요"
              required
              disabled={pending}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-white outline-none focus:border-jarvis-cyan"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm text-slate-300">
            <span className="flex items-center justify-between">
              <span>
                비밀번호 {mode === "signUp" && <span className="text-xs text-slate-500">(10자 이상)</span>}
              </span>
              <span className="text-xs text-slate-400">
                {password.length > 0 ? `${password.length}자 입력됨` : ""}
              </span>
            </span>
            <div className="relative flex items-center">
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "signIn" ? "current-password" : "new-password"}
                required
                disabled={pending}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-black/30 py-2 pl-3 pr-16 text-white outline-none focus:border-jarvis-cyan"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 보기"}
                className="absolute right-2 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300 transition hover:border-jarvis-cyan hover:text-jarvis-cyan"
              >
                {showPassword ? "숨기기" : "👁 보기"}
              </button>
            </div>
          </label>

          {error && (
            <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 py-2 font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "처리 중..." : mode === "signIn" ? "로그인" : "가입하기"}
          </button>
        </form>

        <button
          type="button"
          onClick={() => {
            setMode(mode === "signIn" ? "signUp" : "signIn");
            setError(null);
          }}
          className="mt-4 w-full text-center text-sm text-slate-400 underline-offset-4 hover:text-jarvis-cyan hover:underline"
        >
          {mode === "signIn" ? "계정이 없으신가요? 회원가입" : "이미 계정이 있나요? 로그인"}
        </button>
      </div>
    </main>
  );
}
