// 외부 앱 검색 및 동적 연결 도구 (1,000+ Composio 앱 전체 지원)
//  - search_integrations: 원하는 앱(예: Discord, Figma, Trello, Jira, Telegram 등)을 검색해 slug 와 설명을 확인
//  - connect_integration: 고정 11개 제한 없이 어떤 앱이든 찾아 OAuth 연결을 시작하고 Integrations Dock 에 공식 로고와 함께 표시
import { z } from "zod";
import {
  ComposioNotConfiguredError,
  ComposioPermissionError,
  resolveComposioToolkit,
  searchComposioToolkits,
} from "../composio";
import { connectApp, disconnectApp, getVerifiedUser, refreshStatus } from "../integrations";
import { ToolInputError, type ToolHandler } from "./types";

const searchSchema = z.object({
  query: z.string().trim().min(1).max(80),
});

export const searchIntegrations: ToolHandler = async (_convex, rawArgs) => {
  const parsed = searchSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new ToolInputError("검색할 앱 이름이나 키워드(query)를 입력해 주세요. 예: 'discord', '디스코드', 'figma'");
  }
  try {
    const apps = await searchComposioToolkits(parsed.data.query, 10);
    return {
      ok: true,
      summary: `앱 검색 '${parsed.data.query}': ${apps.length}개 발견`,
      data: {
        ok: true,
        query: parsed.data.query,
        count: apps.length,
        apps: apps.map((a) => ({
          slug: a.slug,
          name: a.name,
          description: a.description,
          tools_count: a.toolsCount,
        })),
        hint: "원하는 앱의 slug 로 connect_integration(operation: 'connect', app: slug)을 호출하면 Integrations Dock 에 로고와 로그인 버튼이 즉시 나타납니다.",
      },
    };
  } catch (err) {
    if (err instanceof ComposioNotConfiguredError) {
      throw new ToolInputError("서버에 Composio가 설정되지 않았습니다.");
    }
    if (err instanceof ComposioPermissionError) {
      throw new ToolInputError("Composio API 키 권한이 부족합니다.");
    }
    throw err;
  }
};

const connectSchema = z.object({
  operation: z.enum(["connect", "status", "disconnect", "search"]),
  app: z.string().trim().min(1).max(80),
});

export const connectIntegration: ToolHandler = async (convex, rawArgs) => {
  const parsed = connectSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new ToolInputError(
      "인자가 올바르지 않습니다. operation(connect/status/disconnect/search)과 연결할 앱 이름 또는 슬러그(app)를 입력해 주세요.",
    );
  }
  const { operation, app: rawApp } = parsed.data;

  if (operation === "search") {
    return searchIntegrations(convex, { query: rawApp });
  }

  const user = await getVerifiedUser(convex);
  if (!user) throw new ToolInputError("로그인 정보를 확인하지 못했습니다.");

  try {
    const toolkit = await resolveComposioToolkit(rawApp);
    if (!toolkit) {
      const candidates = await searchComposioToolkits(rawApp, 5);
      const hint =
        candidates.length > 0
          ? ` 비슷한 앱 후보: ${candidates.map((c) => `${c.name}(${c.slug})`).join(", ")}`
          : "";
      throw new ToolInputError(`'${rawApp}'에 해당하는 외부 앱을 찾지 못했습니다.${hint}`);
    }

    const appName = toolkit.name;

    if (operation === "connect") {
      const result = await connectApp(convex, user.userId, toolkit);
      if (result.status === "connected") {
        return {
          ok: true,
          summary: `${appName} 이미 연결됨`,
          data: {
            ok: true,
            app: toolkit.slug,
            name: appName,
            logo_url: toolkit.logoUrl,
            status: "connected",
            message: `${appName}은(는) 이미 연결되어 있으며 Integrations Dock에 로고와 함께 표시되어 있습니다.`,
          },
        };
      }
      return {
        ok: true,
        summary: `${appName} 연결 시작 (Integrations Dock에 추가됨)`,
        data: {
          ok: true,
          app: toolkit.slug,
          name: appName,
          logo_url: toolkit.logoUrl,
          status: "pending",
          message: `${appName} 앱을 찾아서 화면 우측 상단 Integrations Dock에 로고와 함께 띄웠습니다! 사용자에게 Integrations Dock에 새로 나타난 "${appName} 로그인" 버튼을 눌러 연결을 허용해 달라고 안내하세요.`,
        },
      };
    }

    if (operation === "status") {
      const status = await refreshStatus(convex, user.userId, toolkit);
      return {
        ok: true,
        summary: `${appName} 연결 상태: ${status}`,
        data: { ok: true, app: toolkit.slug, name: appName, status },
      };
    }

    await disconnectApp(user.userId, toolkit.slug);
    return {
      ok: true,
      summary: `${appName} 연결 해제`,
      data: { ok: true, app: toolkit.slug, name: appName, status: "disconnected" },
    };
  } catch (err) {
    if (err instanceof ToolInputError) throw err;
    if (err instanceof ComposioNotConfiguredError) {
      throw new ToolInputError("서버에 Composio가 설정되지 않아 외부 앱을 연결할 수 없습니다.");
    }
    if (err instanceof ComposioPermissionError) {
      throw new ToolInputError("Composio API 키 권한이 부족해서 연결을 진행할 수 없습니다.");
    }
    console.error("connect_integration 오류:", err);
    throw new ToolInputError(`'${rawApp}' 앱은 현재 OAuth 자동 연결을 지원하지 않거나 추가 설정이 필요한 앱입니다.`);
  }
};
