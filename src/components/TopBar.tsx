"use client";
// 상단 바: 앱 제목 / Convex 연결 상태 / 사용자 이름 / 내 계정·비밀번호 관리 / 로그아웃
import { FormEvent, useEffect, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";
import { authErrorToMessage } from "@/components/AuthForm";
import { LOGIN_SYNC_KEY } from "@/hooks/useSupabaseLoginSync";

export function TopBar() {
  const convex = useConvex();
  const viewer = useQuery(api.users.viewer);
  const { signOut } = useAuthActions();
  const changePassword = useMutation(api.auth.changePassword);

  // Convex 실시간 연결(WebSocket) 상태를 구독해서 알약(pill)에 표시합니다.
  const [connected, setConnected] = useState(() => convex.connectionState().isWebSocketConnected);
  useEffect(() => {
    return convex.subscribeToConnectionState((state) => {
      setConnected(state.isWebSocketConnected);
    });
  }, [convex]);

  // 비밀번호 확인/변경 모달 상태
  const [openModal, setOpenModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalSuccess, setModalSuccess] = useState<string | null>(null);

  function closeModal() {
    setOpenModal(false);
    setCurrentPassword("");
    setNewPassword("");
    setShowCurrent(false);
    setShowNew(false);
    setModalError(null);
    setModalSuccess(null);
  }

  async function handlePasswordChange(e: FormEvent) {
    e.preventDefault();
    setModalError(null);
    setModalSuccess(null);
    setSaving(true);
    try {
      const result = await changePassword({
        currentPassword,
        newPassword,
      });
      if (!result.success) {
        setModalError(authErrorToMessage(result.userError as { error: string }));
        return;
      }
      setModalSuccess("비밀번호가 성공적으로 변경되었습니다! 아래 입력칸에서 새 비밀번호를 확인해 두세요.");
      setCurrentPassword("");
    } catch {
      setModalError("비밀번호 변경 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <header className="glass flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <h1 className="text-sm font-semibold tracking-[0.3em] text-jarvis-cyan">
          JARVIS CONTROL CENTER
        </h1>
        <div className="flex items-center gap-3">
          <span
            className={`flex items-center gap-2 rounded-full px-3 py-1 text-xs ${
              connected ? "bg-emerald-500/10 text-emerald-300" : "bg-amber-500/10 text-amber-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-400" : "animate-pulse bg-amber-400"}`}
            />
            {connected ? "Live Sync" : "Reconnecting..."}
          </span>

          <span className="text-sm font-medium text-slate-200">{viewer?.username ?? "..."}</span>

          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setModalSuccess(null);
              setOpenModal(true);
            }}
            className="rounded-lg border border-white/10 px-3 py-1 text-xs text-slate-300 transition hover:border-jarvis-cyan hover:text-jarvis-cyan"
          >
            🔑 계정·비번
          </button>

          <button
            type="button"
            onClick={() => {
              // 다음 로그인 때 Supabase에 다시 기록되도록 표시를 지웁니다.
              sessionStorage.removeItem(LOGIN_SYNC_KEY);
              void signOut();
            }}
            className="rounded-lg border border-white/10 px-3 py-1 text-sm text-slate-300 transition hover:border-jarvis-cyan hover:text-jarvis-cyan"
          >
            로그아웃
          </button>
        </div>
      </header>

      {/* 내 계정 아이디 확인 및 비밀번호 변경 모달 (비밀번호 보기/숨기기 지원) */}
      {openModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="glass w-full max-w-md p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">🔑 내 계정 & 비밀번호 관리</h2>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-md px-2 py-1 text-sm text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm">
              <p className="text-xs text-slate-400">현재 로그인된 정확한 아이디</p>
              <p className="mt-0.5 font-mono text-jarvis-cyan">{viewer?.username ?? "-"}</p>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-slate-400">
              보안을 위해 기존 비밀번호는 복호화가 불가능한 단방향 암호화(Scrypt)로만 저장됩니다. 입력칸의{" "}
              <span className="text-slate-200">👁 보기</span> 버튼을 눌러 글자를 눈으로 직접 확인하면서 비밀번호를 입력하거나 변경하세요.
            </p>

            <form onSubmit={handlePasswordChange} className="mt-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                현재 비밀번호
                <div className="relative flex items-center">
                  <input
                    type={showCurrent ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    disabled={saving}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/40 py-2 pl-3 pr-16 text-sm text-white outline-none focus:border-jarvis-cyan"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((prev) => !prev)}
                    className="absolute right-2 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300 hover:border-jarvis-cyan hover:text-jarvis-cyan"
                  >
                    {showCurrent ? "숨기기" : "👁 보기"}
                  </button>
                </div>
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                <span className="flex items-center justify-between">
                  <span>새 비밀번호 (10자 이상)</span>
                  <span className="text-slate-400">
                    {newPassword.length > 0 ? `${newPassword.length}자` : ""}
                  </span>
                </span>
                <div className="relative flex items-center">
                  <input
                    type={showNew ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    disabled={saving}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-black/40 py-2 pl-3 pr-16 text-sm text-white outline-none focus:border-jarvis-cyan"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((prev) => !prev)}
                    className="absolute right-2 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300 hover:border-jarvis-cyan hover:text-jarvis-cyan"
                  >
                    {showNew ? "숨기기" : "👁 보기"}
                  </button>
                </div>
              </label>

              {modalError && (
                <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {modalError}
                </p>
              )}
              {modalSuccess && (
                <p role="status" className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  {modalSuccess}
                </p>
              )}

              <div className="mt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 hover:bg-white/5"
                >
                  닫기
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-4 py-2 text-xs font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? "변경 중..." : "새 비밀번호 저장"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
