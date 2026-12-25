// 외부 앱 도구(Gmail/Calendar/Notion) 실행 공용 도우미
//  - 로그인 사용자 확인 → Composio 실행 → 오류를 AI가 이해할 수 있는 한국어 메시지(ToolInputError)로 변환
import type { ConvexHttpClient } from "convex/browser";
import type { Id } from "../../../../convex/_generated/dataModel";
import { getAppInfo } from "../../integrations/catalog";
import {
  AppNotConnectedError,
  ComposioNotConfiguredError,
  ComposioPermissionError,
  runComposioTool,
} from "../composio";
import { getVerifiedUser } from "../integrations";
import { ToolInputError } from "./types";

export interface AppCallResult {
  userId: Id<"users">;
  data: Record<string, unknown>;
}

export async function callApp(
  convex: ConvexHttpClient,
  app: string,
  slug: string,
  args: Record<string, unknown>,
): Promise<AppCallResult> {
  const appName = getAppInfo(app)?.name ?? app;
  const user = await getVerifiedUser(convex);
  if (!user) throw new ToolInputError("로그인 정보를 확인하지 못했습니다.");

  try {
    const result = await runComposioTool(user.userId, app, slug, args);
    if (!result.successful) {
      console.error(`${slug} 실패:`, (result.error ?? "").slice(0, 300));
      throw new ToolInputError(`${appName} 작업에 실패했습니다: ${(result.error ?? "알 수 없는 오류").slice(0, 160)}`);
    }
    return { userId: user.userId, data: result.data };
  } catch (err) {
    if (err instanceof AppNotConnectedError) {
      throw new ToolInputError(
        `${appName}이(가) 아직 연결되어 있지 않습니다. "${appName} 연결해줘"라고 말하거나 Integrations Dock에서 연결해 달라고 안내하세요.`,
      );
    }
    if (err instanceof ComposioNotConfiguredError) {
      throw new ToolInputError("서버에 Composio가 설정되지 않았습니다.");
    }
    if (err instanceof ComposioPermissionError) {
      throw new ToolInputError("Composio API 키 권한이 부족해서 작업을 진행할 수 없습니다.");
    }
    if (err instanceof ToolInputError) throw err;
    console.error(`${slug} 오류:`, err);
    throw new ToolInputError(`${appName} 작업 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.`);
  }
}

// 텍스트를 지정한 길이로 자르기
export function clip(text: unknown, max: number): string {
  const s = typeof text === "string" ? text : "";
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max) + "…" : clean;
}

// 이메일 주소 일부 가리기 (활동 로그에 개인정보가 그대로 남지 않게): minsu@gmail.com → m***@gmail.com
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}
