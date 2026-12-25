// connect_integration 도구 실행 로직: "Gmail 연결해줘" 같은 요청을 처리합니다.
//  - connect: 연결 시작(OAuth 링크는 화면의 Integrations Dock에 버튼으로 표시됨)
//  - status: 연결 상태 확인
//  - disconnect: 연결 해제
// ※ 로그인 링크(authUrl)는 AI에게 돌려주지 않습니다. (화면 버튼으로만 전달)
import { z } from "zod";
import { INTEGRATION_SLUGS, getAppInfo } from "../../integrations/catalog";
import { ComposioNotConfiguredError, ComposioPermissionError } from "../composio";
import { connectApp, disconnectApp, getVerifiedUser, refreshStatus } from "../integrations";
import { ToolInputError, type ToolHandler } from "./types";

const argsSchema = z.object({
  operation: z.enum(["connect", "status", "disconnect"]),
  app: z.enum(INTEGRATION_SLUGS as [string, ...string[]]),
});

export const connectIntegration: ToolHandler = async (convex, rawArgs) => {
  const parsed = argsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new ToolInputError(
      `인자가 올바르지 않습니다. operation(connect/status/disconnect)과 app(${INTEGRATION_SLUGS.join(", ")})을 확인하세요.`,
    );
  }
  const { operation, app } = parsed.data;
  const appName = getAppInfo(app)?.name ?? app;

  // 서버가 직접 확인한 "내 정보" (클라이언트가 보낸 값은 쓰지 않음)
  const user = await getVerifiedUser(convex);
  if (!user) throw new ToolInputError("로그인 정보를 확인하지 못했습니다.");

  try {
    if (operation === "connect") {
      const result = await connectApp(convex, user.userId, app);
      if (result.status === "connected") {
        return {
          ok: true,
          summary: `${appName} 이미 연결됨`,
          data: { ok: true, app, status: "connected", message: `${appName}은(는) 이미 연결되어 있습니다.` },
        };
      }
      return {
        ok: true,
        summary: `${appName} 연결 시작 (로그인 대기)`,
        data: {
          ok: true,
          app,
          status: "pending",
          message: `${appName} 연결을 시작했습니다. 화면의 Integrations Dock에 있는 "${appName} 로그인" 버튼을 눌러 허용해 달라고 사용자에게 안내하세요.`,
        },
      };
    }

    if (operation === "status") {
      const status = await refreshStatus(convex, user.userId, app);
      return {
        ok: true,
        summary: `${appName} 연결 상태: ${status}`,
        data: { ok: true, app, status },
      };
    }

    await disconnectApp(user.userId, app);
    return {
      ok: true,
      summary: `${appName} 연결 해제`,
      data: { ok: true, app, status: "disconnected" },
    };
  } catch (err) {
    if (err instanceof ComposioNotConfiguredError) {
      throw new ToolInputError("서버에 Composio가 설정되지 않아 외부 앱을 연결할 수 없습니다.");
    }
    if (err instanceof ComposioPermissionError) {
      throw new ToolInputError("Composio API 키 권한이 부족해서 연결을 진행할 수 없습니다. 관리자에게 키 권한 확인을 요청하세요.");
    }
    throw err;
  }
};
