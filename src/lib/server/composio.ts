// Composio(외부 앱 연결 서비스)와 통신하는 "서버 전용" 도구입니다. COMPOSIO_API_KEY 는 브라우저로 나가지 않습니다.
import { Composio } from "@composio/core";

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

// 연결된 앱의 도구(예: GMAIL_FETCH_EMAILS)를 이 사용자 권한으로 실행합니다.
//  - 사용자가 해당 앱을 연결했는지 먼저 확인하고, 아니면 AppNotConnectedError
//  - 25초 안에 끝나지 않으면 포기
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

// 도구 슬러그가 해당 앱(toolkit)의 도구인지 확인 (예: app="slack" → "SLACK_..." 이어야 함)
export function toolBelongsToApp(app: string, toolSlug: string): boolean {
  const prefix = `${app.toUpperCase().replace(/[^A-Z0-9]/g, "")}_`;
  const normalizedSlug = toolSlug.toUpperCase();
  return normalizedSlug.startsWith(prefix) && /^[A-Z0-9_]{3,120}$/.test(normalizedSlug);
}

// 도구 슬러그가 "읽기 전용(조회/검색)"인지 판별합니다.
// 읽기 전용이 아닌 도구(생성/수정/삭제/전송 등)는 모두 2단계 사용자 확인을 거치게 합니다.
export function isReadOnlyToolSlug(app: string, toolSlug: string): boolean {
  const prefix = `${app.toUpperCase().replace(/[^A-Z0-9]/g, "")}_`;
  const actionPart = toolSlug.toUpperCase().startsWith(prefix)
    ? toolSlug.toUpperCase().slice(prefix.length)
    : toolSlug.toUpperCase();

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

    // 검색어가 너무 구체적이어서 0건이면 해당 앱의 기본 주요 도구 목록을 대신 보여줍니다.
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
