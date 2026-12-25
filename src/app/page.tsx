"use client";
// 메인 페이지: 로그인 상태에 따라 보여줄 화면을 결정하는 "인증 게이트"입니다.
//  - 확인 중   → 로딩 표시 (만약 로컬 Convex DB 서버가 꺼져 있으면 자동으로 /api/dev/ensure-convex 를 호출해 깨웁니다)
//  - 로그인 X  → 로그인/회원가입 폼
//  - 로그인 O  → Control Center
import { useEffect, useState } from "react";
import { useConvexAuth } from "convex/react";
import { AuthForm } from "@/components/AuthForm";
import { Dashboard } from "@/components/Dashboard";

export default function Home() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const [wakingServer, setWakingServer] = useState(false);

  // "INITIALIZING..." 상태가 1.5초 이상 지속되면 로컬 Convex DB 서버를 자동으로 깨웁니다.
  useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(() => {
      setWakingServer(true);
      void fetch("/api/dev/ensure-convex", { method: "POST" }).catch(() => null);
    }, 1500);
    return () => clearTimeout(timer);
  }, [isLoading]);

  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <div className="text-sm tracking-widest text-jarvis-cyan animate-pulse">INITIALIZING...</div>
        {wakingServer && (
          <p className="text-xs text-slate-400">
            로컬 데이터베이스 서버(Convex)를 자동으로 연결하고 있습니다. 잠시만 기다려 주세요…
          </p>
        )}
      </div>
    );
  }

  return isAuthenticated ? <Dashboard /> : <AuthForm />;
}
