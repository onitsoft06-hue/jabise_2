// 지원하는 외부 앱 목록(허용 목록). 서버/브라우저가 함께 사용하는 "공개 데이터"입니다. (비밀 정보 없음)
// - slug 는 Composio 의 toolkit 이름과 같아야 합니다.
// - 이 목록에 없는 앱은 연결 요청 자체를 거절합니다.
// - 새 앱을 추가하려면 아래 배열에 한 줄만 추가하면 됩니다.

export interface IntegrationApp {
  slug: string; // Composio toolkit slug
  name: string; // 화면 표시 이름
  icon: string;
  core: boolean; // 핵심 앱(원래 요구사항)인지
}

export const INTEGRATION_APPS: IntegrationApp[] = [
  // 핵심 3종
  { slug: "gmail", name: "Gmail", icon: "✉️", core: true },
  { slug: "googlecalendar", name: "Google Calendar", icon: "📅", core: true },
  { slug: "notion", name: "Notion", icon: "📝", core: true },
  // 확장 (만능용)
  { slug: "googledrive", name: "Google Drive", icon: "📁", core: false },
  { slug: "googlesheets", name: "Google Sheets", icon: "📊", core: false },
  { slug: "googledocs", name: "Google Docs", icon: "📄", core: false },
  { slug: "slack", name: "Slack", icon: "💬", core: false },
  { slug: "github", name: "GitHub", icon: "🐙", core: false },
  { slug: "linear", name: "Linear", icon: "📐", core: false },
  { slug: "todoist", name: "Todoist", icon: "✅", core: false },
  { slug: "outlook", name: "Outlook", icon: "📨", core: false },
];

export const INTEGRATION_SLUGS = INTEGRATION_APPS.map((a) => a.slug);

// 허용 목록에 있는 앱인지 확인
export function isSupportedApp(slug: unknown): slug is string {
  return typeof slug === "string" && INTEGRATION_SLUGS.includes(slug);
}

export function getAppInfo(slug: string): IntegrationApp | undefined {
  return INTEGRATION_APPS.find((a) => a.slug === slug);
}
