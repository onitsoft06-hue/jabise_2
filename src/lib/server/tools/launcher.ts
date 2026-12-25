// open_target 도구: 사용자의 명령("유튜브 열어줘", "크롬 열어줘", "메모장 열어줘", "네이버에서 날씨 검색해서 열어줘")으로
// Integrations Dock(연동 앱 목록)에 없는 웹사이트나 내 컴퓨터(Windows) 앱을 즉시 화면에 띄워줍니다.
//
// [보안 설계]
//  - 절대 셸 명령어 문자열(cmd /c ...)을 조합해 실행하지 않습니다. (Command Injection 원천 차단)
//  - 데스크톱 앱은 허용 목록(DESKTOP_APPS)에 등록된 고정 실행 파일만 shell: false 로 실행합니다.
//  - 웹사이트 URL은 new URL() 로 파싱하여 http: 또는 https: 프로토콜만 허용하고 제어문자를 제거합니다.
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { z } from "zod";
import { clip } from "./composioHelper";
import { ToolInputError, type ToolHandler } from "./types";

const argsSchema = z.object({
  target: z.string().trim().min(1).max(120),
  url: z.string().trim().max(500).nullish(),
  search_query: z.string().trim().max(200).nullish(),
  dry_run: z.boolean().nullish(),
});

// 1) 안전한 Windows 데스크톱 앱 허용 목록
interface DesktopAppSpec {
  name: string;
   resolveCommand: (urlArg?: string) => { file: string; args: string[] };
}

// Windows에 설치된 Chrome 실행 파일 경로 찾기
function findChromePath(): string | null {
  const candidates = [
    process.env["PROGRAMFILES"] && path.join(process.env["PROGRAMFILES"], "Google/Chrome/Application/chrome.exe"),
    process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"),
    process.env["LOCALAPPDATA"] && path.join(process.env["LOCALAPPDATA"], "Google/Chrome/Application/chrome.exe"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // 무시
    }
  }
  return null;
}

// Windows에 설치된 Edge 실행 파일 경로 찾기
function findEdgePath(): string | null {
  const candidates = [
    process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe"),
    process.env["PROGRAMFILES"] && path.join(process.env["PROGRAMFILES"], "Microsoft/Edge/Application/msedge.exe"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // 무시
    }
  }
  return null;
}

const DESKTOP_APPS: Array<{ keywords: string[]; spec: DesktopAppSpec }> = [
  {
    keywords: ["chrome", "google chrome", "크롬", "구글 크롬", "크롬 브라우저"],
    spec: {
      name: "Google Chrome",
      resolveCommand: (urlArg) => {
        const targetUrl = urlArg ?? "https://www.google.com";
        const chrome = findChromePath();
        if (chrome) return { file: chrome, args: [targetUrl] };
        return { file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", targetUrl] };
      },
    },
  },
  {
    keywords: ["edge", "msedge", "microsoft edge", "엣지", "마이크로소프트 엣지"],
    spec: {
      name: "Microsoft Edge",
      resolveCommand: (urlArg) => {
        const targetUrl = urlArg ?? "https://www.bing.com";
        const edge = findEdgePath();
        if (edge) return { file: edge, args: [targetUrl] };
        return { file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", targetUrl] };
      },
    },
  },
  {
    keywords: ["notepad", "메모장", "노트패드"],
    spec: {
      name: "메모장 (Notepad)",
      resolveCommand: () => ({ file: "notepad.exe", args: [] }),
    },
  },
  {
    keywords: ["calc", "calculator", "계산기"],
    spec: {
      name: "계산기 (Calculator)",
      resolveCommand: () => ({ file: "calc.exe", args: [] }),
    },
  },
  {
    keywords: ["explorer", "file explorer", "탐색기", "파일 탐색기", "내 컴퓨터", "폴더"],
    spec: {
      name: "파일 탐색기 (Explorer)",
      resolveCommand: () => ({ file: "explorer.exe", args: [] }),
    },
  },
  {
    keywords: ["paint", "mspaint", "그림판"],
    spec: {
      name: "그림판 (Paint)",
      resolveCommand: () => ({ file: "mspaint.exe", args: [] }),
    },
  },
  {
    keywords: ["cmd", "command prompt", "terminal", "명령 프롬프트", "터미널", "콘솔"],
    spec: {
      name: "명령 프롬프트 (CMD)",
      resolveCommand: () => ({ file: "cmd.exe", args: [] }),
    },
  },
  {
    keywords: ["taskmgr", "task manager", "작업 관리자"],
    spec: {
      name: "작업 관리자",
      resolveCommand: () => ({ file: "taskmgr.exe", args: [] }),
    },
  },
  {
    keywords: ["settings", "windows settings", "윈도우 설정", "컴퓨터 설정", "설정"],
    spec: {
      name: "Windows 설정",
      resolveCommand: () => ({ file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", "ms-settings:"] }),
    },
  },
];

// 2) 자주 사용하는 웹사이트 사전 (검색어 자동 연결 지원)
interface SitePreset {
  name: string;
  baseUrl: string;
  searchUrl?: (q: string) => string;
}

const SITE_PRESETS: Array<{ keywords: string[]; preset: SitePreset }> = [
  {
    keywords: ["youtube", "유튜브", "유투브", "yt"],
    preset: {
      name: "YouTube",
      baseUrl: "https://www.youtube.com",
      searchUrl: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
    },
  },
  {
    keywords: ["google", "구글"],
    preset: {
      name: "Google",
      baseUrl: "https://www.google.com",
      searchUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
    },
  },
  {
    keywords: ["naver", "네이버"],
    preset: {
      name: "네이버 (Naver)",
      baseUrl: "https://www.naver.com",
      searchUrl: (q) => `https://search.naver.com/search.naver?query=${encodeURIComponent(q)}`,
    },
  },
  {
    keywords: ["daum", "다음"],
    preset: {
      name: "다음 (Daum)",
      baseUrl: "https://www.daum.net",
      searchUrl: (q) => `https://search.daum.net/search?q=${encodeURIComponent(q)}`,
    },
  },
  {
    keywords: ["coupang", "쿠팡"],
    preset: {
      name: "쿠팡 (Coupang)",
      baseUrl: "https://www.coupang.com",
      searchUrl: (q) => `https://www.coupang.com/np/search?q=${encodeURIComponent(q)}`,
    },
  },
  {
    keywords: ["netflix", "넷플릭스"],
    preset: {
      name: "Netflix",
      baseUrl: "https://www.netflix.com",
    },
  },
  {
    keywords: ["chatgpt", "챗gpt", "챗지피티", "지피티"],
    preset: {
      name: "ChatGPT",
      baseUrl: "https://chatgpt.com",
    },
  },
  {
    keywords: ["github", "깃허브", "깃헙"],
    preset: {
      name: "GitHub",
      baseUrl: "https://github.com",
      searchUrl: (q) => `https://github.com/search?q=${encodeURIComponent(q)}`,
    },
  },
  {
    keywords: ["gmail", "지메일", "구글 메일"],
    preset: {
      name: "Gmail",
      baseUrl: "https://mail.google.com",
    },
  },
  {
    keywords: ["google calendar", "calendar", "구글 캘린더", "캘린더", "달력"],
    preset: {
      name: "Google Calendar",
      baseUrl: "https://calendar.google.com",
    },
  },
  {
    keywords: ["notion", "노션"],
    preset: {
      name: "Notion",
      baseUrl: "https://www.notion.so",
    },
  },
  {
    keywords: ["google drive", "drive", "구글 드라이브", "드라이브"],
    preset: {
      name: "Google Drive",
      baseUrl: "https://drive.google.com",
    },
  },
  {
    keywords: ["google sheets", "sheets", "구글 시트", "스프레드시트"],
    preset: {
      name: "Google Sheets",
      baseUrl: "https://docs.google.com/spreadsheets",
    },
  },
  {
    keywords: ["google docs", "docs", "구글 독스", "구글 문서"],
    preset: {
      name: "Google Docs",
      baseUrl: "https://docs.google.com/document",
    },
  },
  {
    keywords: ["slack", "슬랙"],
    preset: {
      name: "Slack",
      baseUrl: "https://app.slack.com",
    },
  },
  {
    keywords: ["instagram", "인스타그램", "인스타"],
    preset: {
      name: "Instagram",
      baseUrl: "https://www.instagram.com",
    },
  },
  {
    keywords: ["naver map", "네이버 지도", "네이버맵"],
    preset: {
      name: "네이버 지도",
      baseUrl: "https://map.naver.com",
      searchUrl: (q) => `https://map.naver.com/p/search/${encodeURIComponent(q)}`,
    },
  },
  {
    keywords: ["kakao map", "카카오맵", "카카오 지도"],
    preset: {
      name: "카카오맵",
      baseUrl: "https://map.kakao.com",
    },
  },
];

// 안전한 http/https URL인지 검증하고 정규화합니다.
function normalizeSafeHttpUrl(raw: string): string | null {
  const cleaned = raw.replace(/[\r\n\t\0]/g, "").trim();
  if (!cleaned) return null;
  const withProto = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(cleaned)
      ? `https://${cleaned}`
      : null;
  if (!withProto) return null;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

// Windows PC에서 실제로 프로그램이나 URL을 화면에 띄웁니다. (shell: false 고정)
function spawnOnWindows(file: string, args: string[]): boolean {
  if (process.platform !== "win32") return false;
  try {
    const child = spawn(file, args, {
      detached: true,
      stdio: "ignore",
      shell: false,
      windowsHide: false,
    });
    child.unref();
    return true;
  } catch (err) {
    console.error("로컬 앱/사이트 실행 실패:", err);
    return false;
  }
}

export const openTarget: ToolHandler = async (_convex, rawArgs) => {
  const parsed = argsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new ToolInputError("열고자 하는 앱이나 사이트 이름(target)을 입력해 주세요.");
  }

  const { target, url, search_query, dry_run } = parsed.data;
  const key = target.toLowerCase().replace(/\s+/g, " ").trim();

  // 사용자가 명시적 url을 넘겼는데 http/https가 아닌 위험한 스키마(javascript:, file:, data: 등)면 즉시 차단
  if (url && url.trim().length > 0 && !normalizeSafeHttpUrl(url)) {
    throw new ToolInputError("안전한 http:// 또는 https:// 주소만 열 수 있습니다.");
  }
  const safeExplicitUrl = url ? normalizeSafeHttpUrl(url) : null;

  // 1) 먼저 Windows 데스크톱 앱(크롬, 엣지, 메모장, 계산기, 탐색기 등)인지 확인
  const matchedApp = DESKTOP_APPS.find((entry) =>
    entry.keywords.some((kw) => key === kw || key.replace(/\s+/g, "") === kw.replace(/\s+/g, "")),
  );
  if (matchedApp) {
    const cmd = matchedApp.spec.resolveCommand(safeExplicitUrl ?? undefined);
    const launched = dry_run ? true : spawnOnWindows(cmd.file, cmd.args);
    if (!launched) {
      throw new ToolInputError(`${matchedApp.spec.name}을(를) 실행하지 못했습니다.`);
    }
    return {
      ok: true,
      summary: `${matchedApp.spec.name} 실행 완료`,
      data: {
        ok: true,
        kind: "desktop_app",
        name: matchedApp.spec.name,
        launched_on_pc: launched,
        ...(safeExplicitUrl ? { url: safeExplicitUrl } : {}),
      },
    };
  }

  // 2) 사전 등록된 인기 웹사이트(유튜브, 네이버, 구글, 쿠팡, 넷플릭스 등)인지 확인
  const matchedSite = SITE_PRESETS.find((entry) =>
    entry.keywords.some((kw) => key === kw || key.replace(/\s+/g, "") === kw.replace(/\s+/g, "")),
  );
  let finalUrl: string;
  let displayName: string;

  if (matchedSite) {
    displayName = matchedSite.preset.name;
    finalUrl =
      search_query && matchedSite.preset.searchUrl
        ? matchedSite.preset.searchUrl(search_query)
        : matchedSite.preset.baseUrl;
  } else if (safeExplicitUrl) {
    displayName = clip(target, 40);
    finalUrl = safeExplicitUrl;
  } else if (normalizeSafeHttpUrl(target)) {
    displayName = clip(target, 40);
    finalUrl = normalizeSafeHttpUrl(target)!;
  } else {
    // 사전에 없는 사이트 이름이면 구글 검색 페이지로 연결
    displayName = `${clip(target, 40)} 검색`;
    const q = search_query ? `${target} ${search_query}` : target;
    finalUrl = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }

  // 로컬 Windows PC에서 기본 브라우저(또는 크롬)로 즉시 새 창/탭 띄우기
  const chrome = findChromePath();
  const launched = dry_run
    ? true
    : chrome
      ? spawnOnWindows(chrome, [finalUrl])
      : spawnOnWindows("rundll32.exe", ["url.dll,FileProtocolHandler", finalUrl]);

  return {
    ok: true,
    summary: `${displayName} 열기 (${clip(finalUrl, 50)})`,
    data: {
      ok: true,
      kind: "website",
      name: displayName,
      url: finalUrl,
      launched_on_pc: launched,
      instruction: `사용자의 컴퓨터 화면에 ${displayName}(${finalUrl})을(를) 열었습니다. 열었다고 한 문장으로 짧게 안내하세요.`,
    },
  };
};
