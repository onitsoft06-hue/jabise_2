// 기본 추천 앱 목록 + 동적 앱 로고/형식 도우미 (서버/브라우저 공용, 비밀 정보 없음)
// - INTEGRATION_APPS 는 Integrations Dock 에 기본으로 보이는 추천 앱들이며,
//   이 목록에 없는 1,000개 이상의 Composio 앱도 자비스나 검색창을 통해 언제든 찾아 연결할 수 있습니다!

export interface IntegrationApp {
  slug: string; // Composio toolkit slug
  name: string; // 화면 표시 이름
  icon: string; // 로고 이미지 로드 실패 시 대체 아이콘
  logoUrl: string; // 공식 앱 로고 URL
  core: boolean; // 핵심 추천 앱 표시(★)
}

// 슬러그로부터 기본 공식 로고 URL 생성
export function buildDefaultLogoUrl(slug: string): string {
  return `https://logos.composio.dev/api/${encodeURIComponent(slug.toLowerCase())}`;
}

export const INTEGRATION_APPS: IntegrationApp[] = [
  // 핵심 3종
  { slug: "gmail", name: "Gmail", icon: "✉️", logoUrl: buildDefaultLogoUrl("gmail"), core: true },
  { slug: "googlecalendar", name: "Google Calendar", icon: "📅", logoUrl: buildDefaultLogoUrl("googlecalendar"), core: true },
  { slug: "notion", name: "Notion", icon: "📝", logoUrl: buildDefaultLogoUrl("notion"), core: true },
  // 기본 추천 앱
  { slug: "googledrive", name: "Google Drive", icon: "📁", logoUrl: buildDefaultLogoUrl("googledrive"), core: false },
  { slug: "googlesheets", name: "Google Sheets", icon: "📊", logoUrl: buildDefaultLogoUrl("googlesheets"), core: false },
  { slug: "googledocs", name: "Google Docs", icon: "📄", logoUrl: buildDefaultLogoUrl("googledocs"), core: false },
  { slug: "slack", name: "Slack", icon: "💬", logoUrl: buildDefaultLogoUrl("slack"), core: false },
  { slug: "github", name: "GitHub", icon: "🐙", logoUrl: buildDefaultLogoUrl("github"), core: false },
  { slug: "linear", name: "Linear", icon: "📐", logoUrl: buildDefaultLogoUrl("linear"), core: false },
  { slug: "todoist", name: "Todoist", icon: "✅", logoUrl: buildDefaultLogoUrl("todoist"), core: false },
  { slug: "outlook", name: "Outlook", icon: "📨", logoUrl: buildDefaultLogoUrl("outlook"), core: false },
];

export const INTEGRATION_SLUGS = INTEGRATION_APPS.map((a) => a.slug);

// 안전한 Composio toolkit slug 형식인지 확인 (소문자, 숫자, 언더바 2~60자)
export function isValidAppSlug(slug: unknown): slug is string {
  return typeof slug === "string" && /^[a-z0-9_]{2,60}$/.test(slug);
}

// 하위 호환용: 형식상 유효한 슬러그면 통과시키고, 실제 존재 여부는 서버가 Composio에서 직접 검증합니다.
export function isSupportedApp(slug: unknown): slug is string {
  return isValidAppSlug(slug);
}

export function getAppInfo(slug: string): IntegrationApp | undefined {
  return INTEGRATION_APPS.find((a) => a.slug === slug);
}
