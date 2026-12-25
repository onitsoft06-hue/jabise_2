"use client";
// 로그인 전용 폼 컴포넌트 (개인 전용 보안 모드: 외부인의 신규 회원가입 비활성화)
// - 비밀번호가 점(••••)으로만 보여 헷갈리지 않도록 '👁 보기 / 숨기기' 버튼을 제공합니다.
import { FormEvent, useState } from "react";
import { useSignInWithUsernamePassword } from "@convex-dev/auth/methods/username-password/react";
import { api } from "../../convex/_generated/api";

// 서버가 돌려주는 에러 코드를 사용자가 이해할 수 있는 한국어 문구로 바꿉니다.
export function authErrorToMessage(userError: { error: string } & Record<string, unknown>): string {
  switch (userError.error) {
    case "USER_NOT_FOUND":
      return "등록되지 않은 아이디입니다.";
    case "INVALID_CREDENTIALS":
      return "아이디 또는 비밀번호가 일치하지 않습니다.";
    case "RATE_LIMITED":
      return "시도 횟수가 너무 많습니다. 잠시 후 다시 시도해 주세요.";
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
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // 비밀번호 글자를 눈으로 직접 볼 수 있게 해주는 토글 상태
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { signIn, pending } = useSignInWithUsernamePassword(api.auth);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const result = await signIn({ username: username.trim(), password });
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
        <h1 className="mt-3 text-center text-2xl font-semibold">로그인</h1>
        <p className="mt-1.5 text-center text-xs text-slate-400">
          🔒 승인된 소유자 전용 비공개 시스템
        </p>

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
              <span>비밀번호</span>
              <span className="text-xs text-slate-400">
                {password.length > 0 ? `${password.length}자 입력됨` : ""}
              </span>
            </span>
            <div className="relative flex items-center">
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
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
            {pending ? "인증 중..." : "로그인"}
          </button>
        </form>
      </div>
    </main>
  );
}
