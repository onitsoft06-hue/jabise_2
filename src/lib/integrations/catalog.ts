// 28종 카테고리별 추천 앱 카탈로그 + 동적 앱 로고/형식 도우미 (서버/브라우저 공용, 비밀 정보 없음)
// - INTEGRATION_APPS 는 Integrations Dock 에 기본으로 보이는 28개 인기 앱들이며,
//   이 목록에 없는 1,000개 이상의 Composio 앱도 자비스나 검색창을 통해 언제든 찾아 연결할 수 있습니다!

export type IntegrationCategory = "docs" | "comm" | "media" | "work";

export const INTEGRATION_CATEGORY_LABELS: Record<IntegrationCategory, string> = {
  docs: "문서·클라우드",
  comm: "소통·회의",
  media: "미디어·디자인",
  work: "업무·개발",
};

export interface IntegrationApp {
  slug: string; // Composio toolkit slug
  name: string; // 화면 표시 이름
  icon: string; // 로고 이미지 로드 실패 시 대체 아이콘
  logoUrl: string; // 공식 앱 로고 URL
  core: boolean; // 핵심 추천 앱 표시(★)
  category: IntegrationCategory; // 카테고리 탭 분류
}

// 슬러그로부터 기본 공식 로고 URL 생성
export function buildDefaultLogoUrl(slug: string): string {
  return `https://logos.composio.dev/api/${encodeURIComponent(slug.toLowerCase())}`;
}

export const INTEGRATION_APPS: IntegrationApp[] = [
  // 1) 문서·클라우드 (7종)
  { slug: "gmail", name: "Gmail", icon: "✉️", logoUrl: buildDefaultLogoUrl("gmail"), core: true, category: "docs" },
  { slug: "googlecalendar", name: "Google Calendar", icon: "📅", logoUrl: buildDefaultLogoUrl("googlecalendar"), core: true, category: "docs" },
  { slug: "notion", name: "Notion", icon: "📝", logoUrl: buildDefaultLogoUrl("notion"), core: true, category: "docs" },
  { slug: "googledrive", name: "Google Drive", icon: "📁", logoUrl: buildDefaultLogoUrl("googledrive"), core: false, category: "docs" },
  { slug: "googlesheets", name: "Google Sheets", icon: "📊", logoUrl: buildDefaultLogoUrl("googlesheets"), core: false, category: "docs" },
  { slug: "googledocs", name: "Google Docs", icon: "📄", logoUrl: buildDefaultLogoUrl("googledocs"), core: false, category: "docs" },
  { slug: "dropbox", name: "Dropbox", icon: "📦", logoUrl: buildDefaultLogoUrl("dropbox"), core: false, category: "docs" },

  // 2) 소통·회의 (6종)
  { slug: "slack", name: "Slack", icon: "💬", logoUrl: buildDefaultLogoUrl("slack"), core: false, category: "comm" },
  { slug: "discord", name: "Discord", icon: "🎧", logoUrl: buildDefaultLogoUrl("discord"), core: false, category: "comm" },
  { slug: "zoom", name: "Zoom", icon: "🎥", logoUrl: buildDefaultLogoUrl("zoom"), core: false, category: "comm" },
  { slug: "microsoft_teams", name: "Microsoft Teams", icon: "👥", logoUrl: buildDefaultLogoUrl("microsoft_teams"), core: false, category: "comm" },
  { slug: "whatsapp", name: "WhatsApp", icon: "📱", logoUrl: buildDefaultLogoUrl("whatsapp"), core: false, category: "comm" },
  { slug: "outlook", name: "Outlook", icon: "📨", logoUrl: buildDefaultLogoUrl("outlook"), core: false, category: "comm" },

  // 3) 미디어·디자인·소셜 (6종)
  { slug: "youtube", name: "YouTube", icon: "▶️", logoUrl: buildDefaultLogoUrl("youtube"), core: false, category: "media" },
  { slug: "canva", name: "Canva", icon: "🎨", logoUrl: buildDefaultLogoUrl("canva"), core: false, category: "media" },
  { slug: "figma", name: "Figma", icon: "🖌️", logoUrl: buildDefaultLogoUrl("figma"), core: false, category: "media" },
  { slug: "reddit", name: "Reddit", icon: "🧡", logoUrl: buildDefaultLogoUrl("reddit"), core: false, category: "media" },
  { slug: "linkedin", name: "LinkedIn", icon: "💼", logoUrl: buildDefaultLogoUrl("linkedin"), core: false, category: "media" },
  { slug: "twitter", name: "X (Twitter)", icon: "🐦", logoUrl: buildDefaultLogoUrl("twitter"), core: false, category: "media" },

  // 4) 업무·개발·예약 (9종)
  { slug: "github", name: "GitHub", icon: "🐙", logoUrl: buildDefaultLogoUrl("github"), core: false, category: "work" },
  { slug: "trello", name: "Trello", icon: "📋", logoUrl: buildDefaultLogoUrl("trello"), core: false, category: "work" },
  { slug: "jira", name: "Jira", icon: "🔷", logoUrl: buildDefaultLogoUrl("jira"), core: false, category: "work" },
  { slug: "asana", name: "Asana", icon: "🎯", logoUrl: buildDefaultLogoUrl("asana"), core: false, category: "work" },
  { slug: "linear", name: "Linear", icon: "📐", logoUrl: buildDefaultLogoUrl("linear"), core: false, category: "work" },
  { slug: "airtable", name: "Airtable", icon: "🗂️", logoUrl: buildDefaultLogoUrl("airtable"), core: false, category: "work" },
  { slug: "calendly", name: "Calendly", icon: "🗓️", logoUrl: buildDefaultLogoUrl("calendly"), core: false, category: "work" },
  { slug: "todoist", name: "Todoist", icon: "✅", logoUrl: buildDefaultLogoUrl("todoist"), core: false, category: "work" },
  { slug: "supabase", name: "Supabase", icon: "⚡", logoUrl: buildDefaultLogoUrl("supabase"), core: false, category: "work" },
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
