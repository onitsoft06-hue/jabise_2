"use client";
// Integrations Dock: 28종 카테고리별 인기 앱 허브 + 1,000+ 동적 앱 검색 + 커스텀 사이트·암호화 API 키 금고
//  - 기본 28종 인기 앱(공식 로고)과 자비스로 동적 연결한 1,000+ Composio 앱을 카테고리별로 관리합니다.
//  - '🔄 동기화' 버튼으로 Composio에 연결된 모든 활성 앱을 한 번에 불러옵니다.
//  - '🔐 + 내 사이트·API' 버튼으로 외부 사이트 도메인과 API 키(AES-256-GCM 암호화 저장)를 등록해
//    자비스가 해당 사이트 안에서 직접 조회·예매·주문 등의 작용을 수행하게 할 수 있습니다.
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";
import {
  buildDefaultLogoUrl,
  INTEGRATION_APPS,
  INTEGRATION_CATEGORY_LABELS,
  type IntegrationCategory,
} from "@/lib/integrations/catalog";

const POLL_INTERVAL_MS = 3000;
const POLL_MAX_MS = 5 * 60 * 1000;

type FilterTab = "all" | "connected" | "custom" | IntegrationCategory;
type CustomAuthType = "bearer" | "header" | "query" | "none";

interface DockAppItem {
  slug: string;
  name: string;
  logoUrl: string;
  fallbackIcon: string;
  core: boolean;
  dynamic: boolean;
  category?: IntegrationCategory;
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

// 공식 앱 로고 이미지 컴포넌트 (로드 실패 시 아이콘으로 대체)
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

function extractHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function IntegrationsDock() {
  const token = useAuthToken();
  const integrations = useQuery(api.integrations.list);
  const customApis = useQuery(api.customApis.list);
  const upsertCustomApi = useMutation(api.customApis.upsert);
  const removeCustomApi = useMutation(api.customApis.remove);

  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [busyApp, setBusyApp] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // 동적 앱 검색 상태
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchedApp[] | null>(null);

  // 커스텀 사이트 & 암호화 API 키 등록 모달 상태
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editingKeyHint, setEditingKeyHint] = useState<string | null>(null);
  const [siteName, setSiteName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [authType, setAuthType] = useState<CustomAuthType>("bearer");
  const [authHeaderName, setAuthHeaderName] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [siteDesc, setSiteDesc] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  async function callApi(path: "connect" | "status" | "disconnect", app: string): Promise<Response> {
    return fetch(`/api/composio/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ app }),
    });
  }

  // 연결 대기(pending) 중인 앱 상태 자동 폴링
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

  // [🔄 동기화] Composio 활성 연결 전체 일괄 동기화
  async function handleSyncAll() {
    if (!token || syncingAll) return;
    setSyncingAll(true);
    setError(null);
    try {
      const res = await fetch("/api/composio/sync-all", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; count?: number; error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? "동기화에 실패했습니다.");
      setNotice(`연결 상태 동기화 완료 (활성 앱 ${body?.count ?? 0}개)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "동기화에 실패했습니다.");
    } finally {
      setSyncingAll(false);
    }
  }

  // [연결] 버튼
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

  // [앱 검색] 실행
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

  // -------- 커스텀 사이트 & 암호화 API 키 등록/수정/삭제 --------
  function openNewCustomModal() {
    setEditingSlug(null);
    setEditingKeyHint(null);
    setSiteName("");
    setBaseUrl("https://");
    setAuthType("bearer");
    setAuthHeaderName("");
    setApiKeyInput("");
    setShowApiKey(false);
    setSiteDesc("");
    setModalError(null);
    setModalOpen(true);
  }

  function openEditCustomModal(item: NonNullable<typeof customApis>[number]) {
    setEditingSlug(item.slug);
    setEditingKeyHint(item.keyHint);
    setSiteName(item.name);
    setBaseUrl(item.baseUrl);
    setAuthType(item.authType);
    setAuthHeaderName(item.authHeaderName ?? "");
    setApiKeyInput("");
    setShowApiKey(false);
    setSiteDesc(item.description);
    setModalError(null);
    setModalOpen(true);
  }

  async function handleSaveCustomApi(e: FormEvent) {
    e.preventDefault();
    setSavingCustom(true);
    setModalError(null);
    try {
      await upsertCustomApi({
        slug: editingSlug ?? undefined,
        name: siteName.trim(),
        baseUrl: baseUrl.trim(),
        authType,
        authHeaderName:
          authType === "header" || authType === "query"
            ? authHeaderName.trim() || (authType === "header" ? "X-API-Key" : "api_key")
            : undefined,
        apiKey: apiKeyInput.trim() || undefined,
        description: siteDesc.trim() || undefined,
      });
      setApiKeyInput(""); // 브라우저 메모리에서 입력한 키 즉시 비우기
      setModalOpen(false);
      setActiveTab("custom");
      setNotice("커스텀 사이트·API가 AES-256-GCM 암호화되어 안전하게 저장되었습니다.");
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "저장하지 못했습니다.");
    } finally {
      setSavingCustom(false);
    }
  }

  async function handleDeleteCustomApi(slug: string, name: string) {
    if (!window.confirm(`'${name}' 사이트 및 암호화된 API 키를 삭제할까요?`)) return;
    try {
      await removeCustomApi({ slug });
      setNotice(`'${name}' 사이트 연동이 삭제되었습니다.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "삭제하지 못했습니다.");
    }
  }

  // 기본 28종 추천 앱 + 동적으로 추가된 앱 병합
  const dockItems: DockAppItem[] = useMemo(() => {
    const defaultSlugs = new Set(INTEGRATION_APPS.map((a) => a.slug));
    const rowMap = new Map((integrations ?? []).map((r) => [r.appName, r]));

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

    const presetItems: DockAppItem[] = INTEGRATION_APPS.map((app) => {
      const row = rowMap.get(app.slug);
      return {
        slug: app.slug,
        name: row?.displayName ?? app.name,
        logoUrl: row?.logoUrl ?? app.logoUrl,
        fallbackIcon: app.icon,
        core: app.core,
        dynamic: false,
        category: app.category,
        status: row?.status ?? "disconnected",
        authUrl: row?.authUrl,
      };
    });

    const rank = { connected: 0, pending: 1, disconnected: 2 };
    return [...dynamicItems, ...presetItems].sort((a, b) => rank[a.status] - rank[b.status]);
  }, [integrations]);

  const filteredDockItems = useMemo(() => {
    if (activeTab === "custom") return [];
    if (activeTab === "all") return dockItems;
    if (activeTab === "connected") {
      return dockItems.filter((i) => i.status === "connected" || i.status === "pending");
    }
    return dockItems.filter((i) => i.category === activeTab);
  }, [dockItems, activeTab]);

  const connectedCount = integrations?.filter((i) => i.status === "connected").length ?? 0;
  const customCount = customApis?.length ?? 0;
  const showCustomCards = activeTab === "custom" || (activeTab === "all" && customCount > 0);

  const tabs: Array<{ id: FilterTab; label: string }> = [
    { id: "all", label: "전체" },
    { id: "connected", label: `연결됨(${connectedCount})` },
    { id: "custom", label: `🔐 내 API(${customCount})` },
    { id: "docs", label: INTEGRATION_CATEGORY_LABELS.docs },
    { id: "comm", label: INTEGRATION_CATEGORY_LABELS.comm },
    { id: "media", label: INTEGRATION_CATEGORY_LABELS.media },
    { id: "work", label: INTEGRATION_CATEGORY_LABELS.work },
  ];

  return (
    <section className="glass flex flex-col gap-3 p-4">
      {/* 상단 타이틀 + 동기화 & 내 사이트·API 추가 버튼 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold tracking-[0.25em] text-jarvis-cyan">INTEGRATIONS DOCK</h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            연결됨 <strong className="text-emerald-300">{connectedCount}</strong> · 내 사이트·API{" "}
            <strong className="text-violet-300">{customCount}</strong>
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleSyncAll()}
            disabled={!token || syncingAll}
            title="Composio에 연결된 모든 앱 상태를 새로고침합니다"
            className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-jarvis-cyan/40 hover:text-white disabled:opacity-40"
          >
            {syncingAll ? "동기화 중…" : "🔄 동기화"}
          </button>
          <button
            type="button"
            onClick={openNewCustomModal}
            disabled={!token}
            className="rounded-lg border border-violet-400/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-40"
          >
            🔐 + 내 사이트·API
          </button>
        </div>
      </div>

      {/* 1,000+ 앱 실시간 검색 바 */}
      <form onSubmit={handleSearch} className="flex gap-1.5">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            if (e.target.value.trim() === "") setSearchResults(null);
          }}
          placeholder="1,000+ 앱 검색·연결 (예: 디스코드, Figma, Trello, YouTube…)"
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

      {/* 카테고리 필터 탭 */}
      <div className="flex flex-wrap gap-1">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                active
                  ? "bg-jarvis-cyan/20 text-jarvis-cyan ring-1 ring-jarvis-cyan/40"
                  : "bg-white/[0.03] text-slate-400 hover:bg-white/[0.07] hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 앱 검색 결과 드롭다운 */}
      {searchResults !== null && (
        <div className="rounded-lg border border-jarvis-cyan/30 bg-black/50 p-2">
          <p className="mb-1.5 px-1 text-[11px] text-slate-400">
            검색 결과 {searchResults.length}개{" "}
            {searchResults.length === 0 && "— 다른 키워드(영문 이름 등)로 검색하거나 '🔐 + 내 사이트·API'로 직접 도메인을 등록해 보세요."}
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

      {/* 등록된 커스텀 사이트 & 암호화 API 키 목록 */}
      {showCustomCards && (
        <div className="flex flex-col gap-1.5">
          {customApis && customApis.length > 0 ? (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {customApis.map((site) => {
                const host = extractHostname(site.baseUrl);
                return (
                  <li
                    key={site._id}
                    className="flex items-center gap-2.5 rounded-lg border border-violet-400/30 bg-violet-500/[0.08] px-3 py-2"
                  >
                    <AppLogo
                      name={site.name}
                      logoUrl={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`}
                      fallbackIcon="🔐"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1 truncate text-xs font-medium text-white">
                        <span className="truncate">{site.name}</span>
                        <span className="rounded bg-violet-400/20 px-1 py-0.5 text-[9px] text-violet-200">
                          내 API
                        </span>
                      </p>
                      <p className="truncate text-[10px] text-violet-200/80" title={site.baseUrl}>
                        {host} · {site.hasApiKey ? `🔒 ${site.keyHint ?? "암호화됨"}` : "공개 API"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditCustomModal(site)}
                        className="rounded-md border border-white/15 px-2 py-1 text-[10px] text-slate-200 hover:border-jarvis-cyan hover:text-jarvis-cyan"
                      >
                        수정
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCustomApi(site.slug, site.name)}
                        className="rounded-md border border-white/15 px-2 py-1 text-[10px] text-slate-300 hover:border-red-300 hover:text-red-300"
                      >
                        삭제
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="rounded-lg border border-dashed border-violet-400/30 bg-violet-500/[0.05] p-3 text-center">
              <p className="text-xs font-medium text-violet-200">
                아직 등록한 커스텀 사이트·API 키가 없습니다.
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                원하는 사이트의 도메인(https://...)과 API 키를 등록하면 자비스가 암호화된 키를 사용해 사이트 내부 조회·예매·주문을 직접 수행합니다.
              </p>
              <button
                type="button"
                onClick={openNewCustomModal}
                className="mt-2 rounded-lg bg-violet-400 px-3 py-1.5 text-xs font-semibold text-black hover:opacity-90"
              >
                🔐 첫 사이트·API 등록하기
              </button>
            </div>
          )}
        </div>
      )}

      {/* 28종 추천 앱 + 동적 추가 앱 카드 그리드 */}
      {activeTab !== "custom" && (
        <ul className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
          {filteredDockItems.length === 0 && (
            <li className="col-span-2 py-4 text-center text-xs text-slate-500">
              해당 탭에 표시할 앱이 없습니다.
            </li>
          )}
          {filteredDockItems.map((app) => {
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
      )}

      {notice && (
        <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">{notice}</p>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </p>
      )}
      <p className="text-[11px] text-slate-500">
        앱 검색·음성 연결은 물론, 외부 사이트의 도메인+API 키를 등록하면 자비스가 그 사이트 안에서도 안전하게 작동합니다.
      </p>

      {/* 커스텀 사이트 도메인 & AES-256-GCM 암호화 API 키 등록 모달 */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-api-modal-title"
        >
          <form
            onSubmit={handleSaveCustomApi}
            className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-violet-400/30 bg-slate-950 p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 id="custom-api-modal-title" className="text-sm font-semibold text-violet-200">
                🔐 {editingSlug ? "내 사이트·API 수정" : "새 사이트 도메인 & API 키 등록"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                ✕ 닫기
              </button>
            </div>

            <p className="text-[11px] leading-relaxed text-slate-400">
              입력하신 API 키는 <strong className="text-emerald-300">AES-256-GCM으로 암호화</strong>되어 저장되며
              지정한 도메인 바깥으로는 절대 전송되지 않습니다. 예매·주문·변경 요청은 항상 사용자 확인 후 실행됩니다.
            </p>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              <span>사이트 이름 *</span>
              <input
                type="text"
                required
                maxLength={80}
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder="예: 영화진흥위원회 KOBIS, 사내 예약 시스템"
                className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-violet-400"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              <span>사이트 도메인 주소 (Base URL, https:// 필수) *</span>
              <input
                type="url"
                required
                maxLength={300}
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.example.com"
                className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white outline-none focus:border-violet-400"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              <span>API 키 전달 방식</span>
              <select
                value={authType}
                onChange={(e) => setAuthType(e.target.value as CustomAuthType)}
                className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-violet-400"
              >
                <option value="bearer">Authorization: Bearer 토큰 헤더 (가장 흔함)</option>
                <option value="header">커스텀 헤더 (예: X-API-Key)</option>
                <option value="query">URL 쿼리 파라미터 (예: ?key=... 또는 ?api_key=...)</option>
                <option value="none">API 키 없음 (공개 API)</option>
              </select>
            </label>

            {(authType === "header" || authType === "query") && (
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                <span>{authType === "header" ? "헤더 이름" : "쿼리 파라미터 이름"}</span>
                <input
                  type="text"
                  maxLength={60}
                  value={authHeaderName}
                  onChange={(e) => setAuthHeaderName(e.target.value)}
                  placeholder={authType === "header" ? "X-API-Key" : "key"}
                  className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white outline-none focus:border-violet-400"
                />
              </label>
            )}

            {authType !== "none" && (
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                <span>
                  API 키 / 시크릿 토큰 {editingSlug ? `(비워두면 기존 ${editingKeyHint ?? "키"} 유지)` : "*"}
                </span>
                <div className="flex gap-1.5">
                  <input
                    type={showApiKey ? "text" : "password"}
                    required={!editingSlug}
                    maxLength={4000}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="발급받은 API 키를 입력하세요"
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white outline-none focus:border-violet-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((v) => !v)}
                    className="rounded-lg border border-white/15 px-2.5 py-2 text-[11px] text-slate-300 hover:text-white"
                  >
                    {showApiKey ? "🙈 숨기기" : "👁 보기"}
                  </button>
                </div>
              </label>
            )}

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              <span>자비스 참고용 엔드포인트/사용법 메모 (선택)</span>
              <textarea
                rows={3}
                maxLength={1000}
                value={siteDesc}
                onChange={(e) => setSiteDesc(e.target.value)}
                placeholder="예: GET /boxoffice/searchDailyBoxOfficeList.json?targetDt=YYYYMMDD 로 일별 박스오피스 조회, POST /reserve 로 좌석 예매"
                className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-violet-400"
              />
            </label>

            {modalError && (
              <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {modalError}
              </p>
            )}

            <div className="mt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs text-slate-300 hover:text-white"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={savingCustom}
                className="rounded-lg bg-gradient-to-r from-violet-400 to-cyan-400 px-4 py-2 text-xs font-semibold text-black hover:opacity-90 disabled:opacity-40"
              >
                {savingCustom ? "암호화 저장 중…" : "🔒 암호화 저장"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
