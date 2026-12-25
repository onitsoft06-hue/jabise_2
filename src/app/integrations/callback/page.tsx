"use client";
// 외부 앱 로그인(OAuth)을 마치고 돌아오는 화면입니다.
// 연결 완료 여부는 이 화면이 아니라, 서버가 Composio에서 직접 확인해서 반영합니다. (위조 방지)
import { useEffect } from "react";

export default function IntegrationCallbackPage() {
  // 팝업으로 열린 경우 잠시 후 자동으로 닫습니다.
  useEffect(() => {
    const timer = setTimeout(() => window.close(), 1500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="glass max-w-sm p-8 text-center">
        <p className="text-lg font-semibold text-jarvis-emerald">✓ 로그인이 완료되었습니다</p>
        <p className="mt-2 text-sm text-slate-400">
          이 창은 자동으로 닫힙니다. 닫히지 않으면 직접 닫고 Jarvis 화면으로 돌아가세요.
        </p>
      </div>
    </main>
  );
}
