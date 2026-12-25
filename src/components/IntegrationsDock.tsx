"use client";
// Integrations Dock: 외부 앱 연결 상태 카드 + 공식 앱 로고 + 무제한 동적 앱 검색/연결
//  - 기본 추천 앱뿐만 아니라 자비스에게 말해서 연결한 1,000+ 모든 외부 앱(Discord, Figma, Trello 등)이
//    실제 공식 앱 로고 이미지와 함께 상단에 실시간으로 표시됩니다.
//  - 독 상단의 검색창에서 원하는 앱을 직접 검색해 바로 연결할 수도 있습니다.
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";
import { buildDefaultLogoUrl, INTEGRATION_APPS } from "@/lib/integrations/catalog";

const POLL_INTERVAL_MS = 3000; // 연결 대기 중 상태 확인 주기
const POLL_MAX_MS = 5 * 60 * 1000; // 최대 5분까지만 확인

interface DockAppItem {
  slug: string;
  name: string;
  logoUrl: string;
  fallbackIcon: string;
  core: boolean;
  dynamic: boolean;
  status: "disconnected" | "pending" | "connected";
  authUrl?: string;
}

interface SearchedApp {
  slug: string;
  name: string;
  logoUrl: string;
  description: string;
  toolsCount: number;
}

// 공식 앱 로고 이미지 컴포넌트 (다크 배경에서도 검은색 심볼이 잘 보이도록 밝은 타일 위에 렌더링, 실패 시 아이콘으로 대체)
function AppLogo({
  name,
  logoUrl,
  fallbackIcon,
}: {
  name: string;
  logoUrl: string;
  fallbackIcon?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl === logoUrl;

  if (!logoUrl || failed) {
    return (
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white/10 text-sm font-bold text-jarvis-cyan"
        aria-hidden="true"
      >
        {fallbackIcon || name.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-white/95 p-1 shadow-sm">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={logoUrl}
        alt={`${name} 로고`}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(logoUrl)}
        className="h-full w-full object-contain"
      />
    </span>
  );
}

export function IntegrationsDock() {
  const token = useAuthToken();
  const integrations = useQuery(api.integrations.list);
  const [busyApp, setBusyApp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 동적 앱 검색 상태
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchedApp[] | null>(null);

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

  // [연결] 버튼 (기본 앱 & 검색된 새 앱 공통)
  async function handleConnect(app: string) {
    setBusyApp(app);
    setError(null);
    const popup = window.open("", "_blank", "width=520,height=720");
    if (popup) popup.opener = null;
    try {
      const res = await callApi("connect", app);
      const body = (await res.json().catch(() => null)) as
        | { status?: string; authUrl?: string; error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? `연결을 시작하지 못했습니다. (${res.status})`);
      setSearchResults(null);
      setSearchQuery("");
      if (body?.status === "connected") {
        popup?.close();
      } else if (body?.authUrl) {
        if (popup) popup.location.href = body.authUrl;
        else window.open(body.authUrl, "_blank", "noopener");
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

  // [앱 검색] 실행 (1,000+ Composio 앱 검색)
  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q || !token) return;
    setSearching(true);
    setError(null);
    try {
      const res = await fetch("/api/composio/search", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; apps?: SearchedApp[]; error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? "앱 검색에 실패했습니다.");
      setSearchResults(body?.apps ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "앱 검색에 실패했습니다.");
    } finally {
      setSearching(false);
    }
  }

  // 기본 추천 앱 + 사용자가 동적으로 찾아 연결(또는 대기)한 모든 앱을 하나로 병합하고,
  // 연결됨(connected) → 로그인 대기(pending) → 미연결(disconnected) 순으로 상단에 배치합니다.
  const dockItems: DockAppItem[] = useMemo(() => {
    const defaultSlugs = new Set(INTEGRATION_APPS.map((a) => a.slug));
    const rowMap = new Map((integrations ?? []).map((r) => [r.appName, r]));

    // 1) 동적으로 추가되어 현재 connected 또는 pending 상태인 앱들
    const dynamicItems: DockAppItem[] = (integrations ?? [])
      .filter((r) => !defaultSlugs.has(r.appName) && (r.status === "connected" || r.status === "pending"))
      .map((r) => ({
        slug: r.appName,
        name: r.displayName ?? r.appName,
        logoUrl: r.logoUrl ?? buildDefaultLogoUrl(r.appName),
        fallbackIcon: "🔌",
        core: false,
        dynamic: true,
        status: r.status,
        authUrl: r.authUrl,
      }));

    // 2) 기본 추천 앱들 (서버에 최신 로고/이름이 저장되어 있으면 우선 사용)
    const presetItems: DockAppItem[] = INTEGRATION_APPS.map((app) => {
      const row = rowMap.get(app.slug);
      return {
        slug: app.slug,
        name: row?.displayName ?? app.name,
        logoUrl: row?.logoUrl ?? app.logoUrl,
        fallbackIcon: app.icon,
        core: app.core,
        dynamic: false,
        status: row?.status ?? "disconnected",
        authUrl: row?.authUrl,
      };
    });

    const rank = { connected: 0, pending: 1, disconnected: 2 };
    return [...dynamicItems, ...presetItems].sort((a, b) => rank[a.status] - rank[b.status]);
  }, [integrations]);

  const connectedCount = integrations?.filter((i) => i.status === "connected").length ?? 0;

  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.25em] text-jarvis-cyan">INTEGRATIONS DOCK</h2>
        <span className="text-xs text-slate-400">
          연결됨 <strong className="text-emerald-300">{connectedCount}</strong> · 1,000+ 앱 지원
        </span>
      </div>

      {/* 1,000+ 앱 실시간 검색 & 추가 바 */}
      <form onSubmit={handleSearch} className="flex gap-1.5">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            if (e.target.value.trim() === "") setSearchResults(null);
          }}
          placeholder="새 앱 검색·연결 (예: 디스코드, Figma, Trello…)"
          maxLength={80}
          disabled={!token}
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-white outline-none focus:border-jarvis-cyan"
        />
        {searchResults !== null && (
          <button
            type="button"
            onClick={() => {
              setSearchResults(null);
              setSearchQuery("");
            }}
            className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
          >
            닫기
          </button>
        )}
        <button
          type="submit"
          disabled={searching || !token || searchQuery.trim().length === 0}
          className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-jarvis-cyan transition hover:bg-jarvis-cyan/20 disabled:opacity-40"
        >
          {searching ? "검색 중…" : "앱 찾기"}
        </button>
      </form>

      {/* 앱 검색 결과 드롭다운 */}
      {searchResults !== null && (
        <div className="rounded-lg border border-jarvis-cyan/30 bg-black/50 p-2">
          <p className="mb-1.5 px-1 text-[11px] text-slate-400">
            검색 결과 {searchResults.length}개 {searchResults.length === 0 && "— 다른 키워드(영문 이름 등)로 검색해 보세요."}
          </p>
          {searchResults.length > 0 && (
            <ul className="flex max-h-44 flex-col gap-1.5 overflow-y-auto pr-1">
              {searchResults.map((item) => {
                const existing = integrations?.find((i) => i.appName === item.slug);
                const isConnected = existing?.status === "connected";
                const busy = busyApp === item.slug;
                return (
                  <li
                    key={item.slug}
                    className="flex items-center gap-2.5 rounded-md bg-white/[0.04] px-2.5 py-1.5"
                  >
                    <AppLogo name={item.name} logoUrl={item.logoUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-white">
                        {item.name}{" "}
                        <span className="font-mono text-[10px] text-slate-500">({item.slug})</span>
                      </p>
                      {item.description && (
                        <p className="truncate text-[10px] text-slate-400">{item.description}</p>
                      )}
                    </div>
                    {isConnected ? (
                      <span className="rounded-md bg-emerald-500/15 px-2 py-1 text-[10px] font-medium text-emerald-300">
                        연결됨
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleConnect(item.slug)}
                        disabled={busy}
                        className="rounded-md bg-jarvis-cyan px-2.5 py-1 text-[11px] font-semibold text-black hover:opacity-90 disabled:opacity-40"
                      >
                        {busy ? "..." : "+ 연결"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* 연결된 앱 + 추천 앱 카드 그리드 (실제 공식 로고 포함) */}
      <ul className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
        {dockItems.map((app) => {
          const { status } = app;
          const busy = busyApp === app.slug;
          return (
            <li
              key={app.slug}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 transition ${
                status === "connected"
                  ? "border border-emerald-500/25 bg-emerald-500/[0.06]"
                  : status === "pending"
                    ? "border border-amber-400/30 bg-amber-500/[0.06]"
                    : "bg-white/[0.03]"
              }`}
            >
              <AppLogo name={app.name} logoUrl={app.logoUrl} fallbackIcon={app.fallbackIcon} />

              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 truncate text-xs font-medium">
                  <span className="truncate">{app.name}</span>
                  {app.core && <span className="text-[9px] text-jarvis-cyan">★</span>}
                  {app.dynamic && (
                    <span className="rounded bg-cyan-500/15 px-1 py-0.5 text-[9px] text-cyan-300">
                      추가됨
                    </span>
                  )}
                </p>
                <p
                  className={`text-[10px] ${
                    status === "connected"
                      ? "font-medium text-emerald-300"
                      : status === "pending"
                        ? "text-amber-300"
                        : "text-slate-500"
                  }`}
                >
                  {status === "connected" ? "● Connected" : status === "pending" ? "연결 대기 중…" : "Connect"}
                </p>
              </div>

              {status === "disconnected" && (
                <button
                  type="button"
                  onClick={() => void handleConnect(app.slug)}
                  disabled={busy || !token}
                  className="rounded-md bg-jarvis-cyan/90 px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-jarvis-cyan disabled:opacity-40"
                >
                  {busy ? "..." : "연결"}
                </button>
              )}
              {status === "pending" && (
                <div className="flex items-center gap-1">
                  {app.authUrl && (
                    <a
                      href={app.authUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-md bg-amber-400/90 px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-amber-300"
                    >
                      로그인
                    </a>
                  )}
                  <button
                    type="button"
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
                  type="button"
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
        “자비스, 디스코드 연결해줘”처럼 어떤 앱이든 말하면 자비스가 찾아서 로고와 함께 여기에 띄워줍니다.
      </p>
    </section>
  );
}
