// Composio(1,000+ 외부 앱 연결 서비스)와 통신하는 "서버 전용" 도구입니다. COMPOSIO_API_KEY 는 브라우저로 나가지 않습니다.
import { Composio } from "@composio/core";
import { buildDefaultLogoUrl, getAppInfo } from "../integrations/catalog";

// Composio 키가 서버에 없을 때
export class ComposioNotConfiguredError extends Error {}
// Composio 키 권한이 부족할 때 (예: session_management 쓰기 권한 없음)
export class ComposioPermissionError extends Error {}
// 사용자가 해당 앱을 아직 연결하지 않았을 때
export class AppNotConnectedError extends Error {
  constructor(public readonly app: string) {
    super(`${app} 앱이 연결되어 있지 않습니다.`);
  }
}

let client: Composio | null = null;
function getClient(): Composio {
  const apiKey = process.env.COMPOSIO_API_KEY?.trim();
  if (!apiKey) throw new ComposioNotConfiguredError("COMPOSIO_API_KEY가 설정되지 않았습니다.");
  if (!client) client = new Composio({ apiKey });
  return client;
}

// Composio 쪽 사용자 id: Convex 사용자 id와 1:1 (접두어를 붙여 구분)
// → 사용자마다 연결이 완전히 분리됩니다.
export function composioUserId(convexUserId: string): string {
  return `jarvis_${convexUserId}`;
}

// 로그인 후 돌아올 주소 (.env.local 의 APP_URL 또는 Vercel 프로덕션 도메인을 자동 인식)
function appUrl(): string {
  const explicit = process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd) return `https://${vercelProd.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) return `https://${vercelUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  return "http://localhost:3000";
}

// 에러가 "권한 부족(403)"인지 확인해서 알아보기 쉬운 에러로 바꿉니다.
function wrapError(err: unknown): never {
  const status = (err as { status?: number }).status;
  const message = String((err as { message?: string }).message ?? err);
  if (status === 403 || /InsufficientPermissions|does not have the permissions/i.test(message)) {
    console.error("Composio 권한 오류:", message.slice(0, 400));
    throw new ComposioPermissionError("Composio API 키 권한이 부족합니다.");
  }
  throw err;
}

// ---------------- 1,000+ 동적 앱(Toolkit) 카탈로그 캐시 & 검색 ----------------

export interface ComposioToolkitInfo {
  slug: string;
  name: string;
  logoUrl: string;
  description: string;
  categories: string[];
  toolsCount: number;
}

// 한국어 앱 이름 → Composio 표준 영문 슬러그/검색어 매핑 사전
const KO_APP_ALIASES: Record<string, string> = {
  지메일: "gmail",
  구글메일: "gmail",
  구글캘린더: "googlecalendar",
  캘린더: "googlecalendar",
  노션: "notion",
  구글드라이브: "googledrive",
  드라이브: "googledrive",
  구글시트: "googlesheets",
  스프레드시트: "googlesheets",
  구글독스: "googledocs",
  구글문서: "googledocs",
  슬랙: "slack",
  깃허브: "github",
  깃헙: "github",
  리니어: "linear",
  투두이스트: "todoist",
  아웃룩: "outlook",
  디스코드: "discord",
  피그마: "figma",
  트렐로: "trello",
  지라: "jira",
  아사나: "asana",
  텔레그램: "telegram",
  유튜브: "youtube",
  유투브: "youtube",
  드롭박스: "dropbox",
  에어테이블: "airtable",
  줌: "zoom",
  원드라이브: "onedrive",
  팀즈: "microsoft_teams",
  마이크로소프트팀즈: "microsoft_teams",
  트위터: "twitter",
  엑스: "twitter",
  링크드인: "linkedin",
  레딧: "reddit",
  스트라이프: "stripe",
  쇼피파이: "shopify",
  수파베이스: "supabase",
  버셀: "vercel",
  클라우드플레어: "cloudflare",
  캘린들리: "calendly",
  허브스팟: "hubspot",
  세일즈포스: "salesforce",
  젠데스크: "zendesk",
  클릭업: "clickup",
  먼데이: "monday",
  인스타그램: "instagram",
  인스타: "instagram",
  페이스북: "facebook",
  왓츠앱: "whatsapp",
  비트버킷: "bitbucket",
  깃랩: "gitlab",
  센트리: "sentry",
  포스트호그: "posthog",
  믹스패널: "mixpanel",
  인터콤: "intercom",
  프레시데스크: "freshdesk",
  컨플루언스: "confluence",
  미로: "miro",
  캔바: "canva",
  웹플로우: "webflow",
};

const TOOLKIT_CACHE_TTL_MS = 10 * 60 * 1000; // 10분 캐시
let toolkitCache: { fetchedAt: number; items: ComposioToolkitInfo[] } | null = null;

function sanitizeLogoUrl(slug: string, rawLogo?: unknown): string {
  if (typeof rawLogo === "string" && rawLogo.startsWith("https://") && rawLogo.length <= 500) {
    return rawLogo;
  }
  return buildDefaultLogoUrl(slug);
}

function normalizeRawToolkit(raw: Record<string, unknown>): ComposioToolkitInfo | null {
  const slug = typeof raw.slug === "string" ? raw.slug.toLowerCase().trim() : "";
  if (!/^[a-z0-9_]{2,60}$/.test(slug)) return null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 100) : slug;
  const meta = (raw.meta ?? {}) as Record<string, unknown>;
  const description =
    typeof meta.description === "string" ? meta.description.replace(/\s+/g, " ").trim().slice(0, 220) : "";
  const rawCats = Array.isArray(meta.categories) ? meta.categories : [];
  const categories = rawCats
    .map((c) => (typeof (c as { name?: unknown })?.name === "string" ? String((c as { name: string }).name) : ""))
    .filter(Boolean)
    .slice(0, 5);
  const toolsCount = typeof meta.toolsCount === "number" ? meta.toolsCount : 0;

  return {
    slug,
    name,
    logoUrl: sanitizeLogoUrl(slug, meta.logo),
    description,
    categories,
    toolsCount,
  };
}

async function getAllToolkitsCached(): Promise<ComposioToolkitInfo[]> {
  if (toolkitCache && Date.now() - toolkitCache.fetchedAt < TOOLKIT_CACHE_TTL_MS) {
    return toolkitCache.items;
  }
  try {
    const composio = getClient();
    const rawList = (await composio.toolkits.get({ limit: 1000 })) as unknown as Array<Record<string, unknown>>;
    const items = (Array.isArray(rawList) ? rawList : [])
      .map(normalizeRawToolkit)
      .filter((x): x is ComposioToolkitInfo => x !== null);
    if (items.length > 0) {
      toolkitCache = { fetchedAt: Date.now(), items };
    }
    return items;
  } catch (err) {
    return wrapError(err);
  }
}

// 한국어/영어 키워드로 Composio의 1,000+ 앱을 검색합니다.
export async function searchComposioToolkits(query: string, limit = 12): Promise<ComposioToolkitInfo[]> {
  const all = await getAllToolkitsCached();
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return all.slice(0, limit);

  const compactKo = trimmed.replace(/\s+/g, "");
  const aliasTarget = KO_APP_ALIASES[compactKo] ?? KO_APP_ALIASES[trimmed];
  const terms = [trimmed, ...(aliasTarget ? [aliasTarget.toLowerCase()] : [])];

  const scored: Array<{ score: number; item: ComposioToolkitInfo }> = [];
  for (const item of all) {
    const slugLower = item.slug.toLowerCase();
    const slugNoUnderscore = slugLower.replace(/_/g, "");
    const nameLower = item.name.toLowerCase();
    const nameNoSpace = nameLower.replace(/\s+/g, "");
    const descLower = item.description.toLowerCase();
    const catLower = item.categories.join(" ").toLowerCase();

    let best = 0;
    for (const term of terms) {
      const termCompact = term.replace(/[\s_-]+/g, "");
      if (slugLower === term || nameLower === term || slugNoUnderscore === termCompact || nameNoSpace === termCompact) {
        best = Math.max(best, 100);
      } else if (slugLower.startsWith(term) || nameLower.startsWith(term) || nameNoSpace.startsWith(termCompact)) {
        best = Math.max(best, 80);
      } else if (slugLower.includes(term) || nameLower.includes(term)) {
        best = Math.max(best, 60);
      } else if (catLower.includes(term) || descLower.includes(term)) {
        best = Math.max(best, 30);
      }
    }
    if (best > 0) {
      // 도구가 많은 주요 앱에 약간의 가산점 부여
      scored.push({ score: best + Math.min(item.toolsCount, 50) * 0.05, item });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}

// 사용자가 입력한 슬러그나 앱 이름(예: "discord", "디스코드", "Google Calendar")을 실제 존재하는 Composio 앱 정보로 확인/변환
export async function resolveComposioToolkit(appOrQuery: string): Promise<ComposioToolkitInfo | null> {
  const raw = appOrQuery.trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  const compact = lower.replace(/\s+/g, "");
  const candidateSlug = KO_APP_ALIASES[compact] ?? KO_APP_ALIASES[lower] ?? lower.replace(/[\s-]+/g, "_");

  // 1) 기본 추천 앱인 경우 빠른 메타데이터 확인 (캐시가 이미 있으면 캐시의 최신 설명/로고 우선)
  const preset = getAppInfo(candidateSlug);
  if (preset && toolkitCache) {
    const cached = toolkitCache.items.find((t) => t.slug === preset.slug);
    if (cached) return cached;
  }

  // 2) 전체 캐시 목록에서 정확한 슬러그 또는 정확한 이름 매칭
  const all = await getAllToolkitsCached();
  const exact = all.find(
    (t) =>
      t.slug === candidateSlug ||
      t.slug.replace(/_/g, "") === candidateSlug.replace(/_/g, "") ||
      t.name.toLowerCase() === lower ||
      t.name.toLowerCase().replace(/\s+/g, "") === compact,
  );
  if (exact) return exact;

  // 3) 혹시 캐시 목록(1000개) 바깥에 있는 유효 슬러그일 수 있으므로 단건 API 조회 시도
  if (/^[a-z0-9_]{2,60}$/.test(candidateSlug)) {
    try {
      const single = (await getClient().toolkits.get(candidateSlug)) as unknown as Record<string, unknown>;
      const normalized = normalizeRawToolkit(single);
      if (normalized) return normalized;
    } catch {
      // 존재하지 않으면 검색 단계로 이동
    }
  }

  // 4) 키워드 검색에서 매우 높은 일치도(80점 이상: 접두어/이름 일치) 결과가 있으면 1순위 선택
  const searched = await searchComposioToolkits(raw, 3);
  if (searched.length === 1) return searched[0];
  if (
    searched.length > 0 &&
    (searched[0].name.toLowerCase().startsWith(lower) || searched[0].slug.startsWith(candidateSlug))
  ) {
    return searched[0];
  }
  return null;
}

// ---------------- OAuth 연결 / 상태 조회 / 해제 / 도구 실행 ----------------

// OAuth 연결 시작: 사용자가 눌러서 로그인할 링크(redirectUrl)를 돌려줍니다.
export async function startConnection(convexUserId: string, app: string): Promise<{ redirectUrl: string }> {
  try {
    const composio = getClient();
    const session = await composio.create(composioUserId(convexUserId), { toolkits: [app] });
    const request = await session.authorize(app, {
      callbackUrl: `${appUrl()}/integrations/callback`,
    });
    if (!request.redirectUrl) throw new Error("Composio가 로그인 링크를 돌려주지 않았습니다.");
    return { redirectUrl: request.redirectUrl };
  } catch (err) {
    return wrapError(err);
  }
}

// 이 사용자가 해당 앱에 "활성(ACTIVE)" 연결을 가지고 있는지 조회 (읽기 전용)
export async function findActiveAccount(convexUserId: string, app: string): Promise<{ id: string } | null> {
  try {
    const composio = getClient();
    const result = await composio.connectedAccounts.list({
      userIds: [composioUserId(convexUserId)],
      toolkitSlugs: [app],
      statuses: ["ACTIVE"],
    });
    const item = result.items?.[0];
    return item ? { id: item.id } : null;
  } catch (err) {
    return wrapError(err);
  }
}

// 이 사용자가 Composio에 활성(ACTIVE) 상태로 연결해 둔 모든 앱 목록을 한 번에 조회합니다. (일괄 동기화용)
export async function listAllActiveAccounts(
  convexUserId: string,
): Promise<Array<{ id: string; slug: string }>> {
  try {
    const composio = getClient();
    const result = await composio.connectedAccounts.list({
      userIds: [composioUserId(convexUserId)],
      statuses: ["ACTIVE"],
    });
    const seen = new Set<string>();
    const activeList: Array<{ id: string; slug: string }> = [];
    for (const raw of (result.items ?? []) as unknown as Array<Record<string, unknown>>) {
      const id = typeof raw.id === "string" ? raw.id : "";
      const toolkitObj = (raw.toolkit ?? {}) as Record<string, unknown>;
      const slugCandidate =
        typeof toolkitObj.slug === "string"
          ? toolkitObj.slug
          : typeof raw.toolkitSlug === "string"
            ? raw.toolkitSlug
            : typeof raw.appName === "string"
              ? raw.appName
              : "";
      const slug = slugCandidate.toLowerCase().trim();
      if (id && /^[a-z0-9_]{2,60}$/.test(slug) && !seen.has(slug)) {
        seen.add(slug);
        activeList.push({ id, slug });
      }
    }
    return activeList;
  } catch (err) {
    return wrapError(err);
  }
}

// 연결 해제: 이 사용자의 해당 앱 연결을 Composio에서 삭제
export async function removeConnections(convexUserId: string, app: string): Promise<number> {
  try {
    const composio = getClient();
    const result = await composio.connectedAccounts.list({
      userIds: [composioUserId(convexUserId)],
      toolkitSlugs: [app],
    });
    let removed = 0;
    for (const item of result.items ?? []) {
      await composio.connectedAccounts.delete(item.id);
      removed++;
    }
    return removed;
  } catch (err) {
    return wrapError(err);
  }
}

// 연결된 앱의 도구(예: GMAIL_FETCH_EMAILS, DISCORD_SEND_MESSAGE 등)를 이 사용자 권한으로 실행합니다.
export async function runComposioTool(
  convexUserId: string,
  app: string,
  slug: string,
  args: Record<string, unknown>,
): Promise<{ successful: boolean; data: Record<string, unknown>; error: string | null }> {
  const active = await findActiveAccount(convexUserId, app);
  if (!active) throw new AppNotConnectedError(app);

  const composio = getClient();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      composio.tools.execute(slug, {
        userId: composioUserId(convexUserId),
        arguments: args,
        dangerouslySkipVersionCheck: true,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("도구 실행 시간이 초과되었습니다.")), 25_000);
      }),
    ]);
    return { successful: result.successful, data: result.data ?? {}, error: result.error ?? null };
  } catch (err) {
    return wrapError(err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// 앱 도구 요약 정보 (AI가 어떤 도구를 어떤 인자로 호출할지 결정할 때 사용)
export interface ComposioToolSummary {
  slug: string;
  name: string;
  description: string;
  read_only: boolean;
  required_params: string[];
  parameters: Record<string, { type: string; description: string }>;
}

// 도구 슬러그가 해당 앱(toolkit)의 도구인지 확인 (예: app="microsoft_teams" → "MICROSOFT_TEAMS_..." 또는 "MICROSOFTTEAMS_...")
export function toolBelongsToApp(app: string, toolSlug: string): boolean {
  const normalizedSlug = toolSlug.toUpperCase();
  if (!/^[A-Z0-9_]{3,140}$/.test(normalizedSlug)) return false;
  const prefixWithUnderscore = `${app.toUpperCase().replace(/[^A-Z0-9_]/g, "")}_`;
  const prefixCompact = `${app.toUpperCase().replace(/[^A-Z0-9]/g, "")}_`;
  return normalizedSlug.startsWith(prefixWithUnderscore) || normalizedSlug.startsWith(prefixCompact);
}

// 도구 슬러그가 "읽기 전용(조회/검색)"인지 판별합니다.
// 읽기 전용이 아닌 도구(생성/수정/삭제/전송 등)는 모두 2단계 사용자 확인을 거치게 합니다.
export function isReadOnlyToolSlug(app: string, toolSlug: string): boolean {
  const upper = toolSlug.toUpperCase();
  const prefixWithUnderscore = `${app.toUpperCase().replace(/[^A-Z0-9_]/g, "")}_`;
  const prefixCompact = `${app.toUpperCase().replace(/[^A-Z0-9]/g, "")}_`;
  const actionPart = upper.startsWith(prefixWithUnderscore)
    ? upper.slice(prefixWithUnderscore.length)
    : upper.startsWith(prefixCompact)
      ? upper.slice(prefixCompact.length)
      : upper;

  // 변경/발송/삭제를 뜻하는 단어가 하나라도 들어 있으면 무조건 확인 필요(false)
  const mutatingPattern =
    /(^|_)(SEND|CREATE|DELETE|REMOVE|UPDATE|ADD|POST|PATCH|PUT|WRITE|UPLOAD|ARCHIVE|CLOSE|MERGE|INVITE|ASSIGN|SET|MOVE|COPY|RENAME|SHARE|PUBLISH|CANCEL|REPLY|FORWARD|TRASH|STAR|UNSTAR|MARK|EXECUTE|RUN|TRIGGER|INSERT|APPEND|CLEAR|RESET|REVOKE|APPROVE|REJECT)(_|$)/;
  if (mutatingPattern.test(actionPart)) return false;

  // 순수 조회 단어로 시작할 때만 읽기 전용(true)으로 인정
  const readPattern = /^(GET|LIST|FETCH|SEARCH|FIND|READ|RETRIEVE|CHECK|VIEW|COUNT|VERIFY|INSPECT)(_|$)/;
  return readPattern.test(actionPart);
}

// 특정 앱(toolkit)에서 사용할 수 있는 도구 목록과 입력 파라미터 스키마를 검색합니다.
export async function searchComposioTools(
  app: string,
  query?: string,
  limit = 12,
): Promise<ComposioToolSummary[]> {
  try {
    const composio = getClient();
    const cleanQuery = query?.trim();
    let rawTools = await composio.tools.getRawComposioTools({
      toolkits: [app],
      ...(cleanQuery ? { search: cleanQuery } : { important: true }),
      limit,
    });

    if (rawTools.length === 0 && cleanQuery) {
      rawTools = await composio.tools.getRawComposioTools({
        toolkits: [app],
        limit,
      });
    }

    return rawTools.slice(0, limit).map((t) => {
      const props = (t.inputParameters?.properties ?? {}) as Record<
        string,
        { type?: unknown; description?: unknown }
      >;
      const parameters: Record<string, { type: string; description: string }> = {};
      for (const [key, val] of Object.entries(props).slice(0, 12)) {
        const typeStr = Array.isArray(val?.type)
          ? val.type.join("|")
          : typeof val?.type === "string"
            ? val.type
            : "any";
        const descStr = typeof val?.description === "string" ? val.description.replace(/\s+/g, " ").trim().slice(0, 120) : "";
        parameters[key] = { type: typeStr, description: descStr };
      }

      return {
        slug: t.slug,
        name: t.name,
        description: (t.description ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
        read_only: isReadOnlyToolSlug(app, t.slug),
        required_params: Array.isArray(t.inputParameters?.required) ? t.inputParameters.required.slice(0, 12) : [],
        parameters,
      };
    });
  } catch (err) {
    return wrapError(err);
  }
}
