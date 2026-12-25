"use client";
// Integrations Dock: 외부 앱 연결 상태 카드 + 연결/해제 버튼
//  - Connect 버튼 → 서버가 OAuth 로그인 링크 발급 → 팝업으로 열기
//  - 연결 대기(Pending) 중에는 "로그인" 버튼(링크)이 계속 표시되고, 서버에서 연결 확인이 되면 자동으로 Connected 로 바뀝니다.
//  - 상태는 Convex 실시간 구독이라 다른 탭에도 즉시 반영됩니다.
import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";
import { INTEGRATION_APPS } from "@/lib/integrations/catalog";

const POLL_INTERVAL_MS = 3000; // 연결 대기 중 상태 확인 주기
const POLL_MAX_MS = 5 * 60 * 1000; // 최대 5분까지만 확인

export function IntegrationsDock() {
  const token = useAuthToken();
  const integrations = useQuery(api.integrations.list);
  const [busyApp, setBusyApp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 서버 API 호출 (로그인 토큰 포함)
  async function callApi(path: "connect" | "status" | "disconnect", app: string): Promise<Response> {
    return fetch(`/api/composio/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ app }),
    });
  }

  // 연결 대기 중인 앱들의 상태를 주기적으로 서버에 확인 (사용자가 로그인을 마치면 자동으로 Connected)
  const pendingKey = (integrations ?? [])
    .filter((i) => i.status === "pending")
    .map((i) => i.appName)
    .join(",");
  useEffect(() => {
    if (!pendingKey || !token) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > POLL_MAX_MS) {
        clearInterval(timer);
        return;
      }
      for (const app of pendingKey.split(",")) {
        void fetch("/api/composio/status", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ app }),
        }).catch(() => undefined);
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [pendingKey, token]);

  // [Connect] 버튼
  async function handleConnect(app: string) {
    setBusyApp(app);
    setError(null);
    // 팝업 차단을 피하려면 "클릭 직후" 먼저 빈 창을 열어야 합니다.
    const popup = window.open("", "_blank", "width=520,height=720");
    if (popup) popup.opener = null; // 보안: 팝업이 이 창을 제어하지 못하게 함
    try {
      const res = await callApi("connect", app);
      const body = (await res.json().catch(() => null)) as
        | { status?: string; authUrl?: string; error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? `연결을 시작하지 못했습니다. (${res.status})`);
      if (body?.status === "connected") {
        popup?.close();
      } else if (body?.authUrl) {
        if (popup) popup.location.href = body.authUrl;
        else window.open(body.authUrl, "_blank", "noopener"); // 팝업이 막혔다면 새 탭으로
      }
    } catch (err) {
      popup?.close();
      setError(err instanceof Error ? err.message : "연결을 시작하지 못했습니다.");
    } finally {
      setBusyApp(null);
    }
  }

  // [해제] / [취소] 버튼
  async function handleDisconnect(app: string) {
    setBusyApp(app);
    setError(null);
    try {
      const res = await callApi("disconnect", app);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `해제하지 못했습니다. (${res.status})`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "해제하지 못했습니다.");
    } finally {
      setBusyApp(null);
    }
  }

  const connectedCount = integrations?.filter((i) => i.status === "connected").length ?? 0;

  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.25em] text-jarvis-cyan">INTEGRATIONS DOCK</h2>
        <span className="text-xs text-slate-400">연결됨 {connectedCount} / {INTEGRATION_APPS.length}</span>
      </div>

      <ul className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
        {INTEGRATION_APPS.map((app) => {
          const row = integrations?.find((i) => i.appName === app.slug);
          const status = row?.status ?? "disconnected"; // 기록이 없으면 연결 안 됨
          const busy = busyApp === app.slug;
          return (
            <li key={app.slug} className="flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
              <span className="text-xl" aria-hidden="true">{app.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">
                  {app.name} {app.core && <span className="text-[9px] text-jarvis-cyan">★</span>}
                </p>
                <p
                  className={`text-[10px] ${
                    status === "connected"
                      ? "text-emerald-300"
                      : status === "pending"
                        ? "text-amber-300"
                        : "text-slate-500"
                  }`}
                >
                  {status === "connected" ? "Connected" : status === "pending" ? "연결 대기 중…" : "Connect"}
                </p>
              </div>

              {status === "disconnected" && (
                <button
                  onClick={() => void handleConnect(app.slug)}
                  disabled={busy || !token}
                  className="rounded-md bg-jarvis-cyan/90 px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-jarvis-cyan disabled:opacity-40"
                >
                  {busy ? "..." : "연결"}
                </button>
              )}
              {status === "pending" && (
                <div className="flex items-center gap-1">
                  {row?.authUrl && (
                    <a
                      href={row.authUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-md bg-amber-400/90 px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-amber-300"
                    >
                      {app.name} 로그인
                    </a>
                  )}
                  <button
                    onClick={() => void handleDisconnect(app.slug)}
                    disabled={busy}
                    className="rounded-md border border-white/15 px-2 py-1 text-[11px] text-slate-300 hover:text-red-300 disabled:opacity-40"
                    aria-label={`${app.name} 연결 취소`}
                  >
                    취소
                  </button>
                </div>
              )}
              {status === "connected" && (
                <button
                  onClick={() => void handleDisconnect(app.slug)}
                  disabled={busy}
                  className="rounded-md border border-white/15 px-2.5 py-1 text-[11px] text-slate-300 hover:border-red-300 hover:text-red-300 disabled:opacity-40"
                >
                  {busy ? "..." : "해제"}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {error && (
        <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </p>
      )}
      <p className="text-[11px] text-slate-500">
        ★ 핵심 앱 · “Jarvis, Gmail 연결해줘”라고 말해도 연결 버튼이 표시됩니다.
      </p>
    </section>
  );
}
