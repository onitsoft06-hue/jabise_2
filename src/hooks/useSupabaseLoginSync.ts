"use client";
// 로그인한 뒤 한 번, 서버 API를 호출해서 Supabase에 "접속 기록"을 남깁니다.
// - 실패해도 앱 사용에는 영향이 없습니다. (조용히 콘솔에만 경고)
// - 같은 탭에서 새로고침할 때마다 중복으로 세지 않도록, 성공하면 탭(sessionStorage)에 표시를 남깁니다.
import { useEffect, useRef } from "react";
import { useAuthToken } from "@convex-dev/auth/react";

export const LOGIN_SYNC_KEY = "jarvis-login-synced";

export function useSupabaseLoginSync() {
  const token = useAuthToken();
  const triedRef = useRef(false); // 이 화면이 열려 있는 동안 한 번만 시도

  useEffect(() => {
    if (!token || triedRef.current) return;
    if (sessionStorage.getItem(LOGIN_SYNC_KEY)) return;
    triedRef.current = true;

    fetch("/api/supabase/sync-login", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (res.ok) sessionStorage.setItem(LOGIN_SYNC_KEY, "1");
        else console.warn("Supabase 사용자 현황 기록을 건너뜀:", res.status);
      })
      .catch((err) => console.warn("Supabase 사용자 현황 기록 실패:", err));
  }, [token]);
}

