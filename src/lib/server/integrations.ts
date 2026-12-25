// 연동(통합) 서비스 로직: Composio 조회 결과(공식 앱 이름 + 공식 앱 로고 포함)를 Convex에 반영합니다.
// API 라우트와 AI 도구(connect_integration)가 함께 사용합니다.
import type { ConvexHttpClient } from "convex/browser";
import { ConvexHttpClient as Client } from "convex/browser";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  findActiveAccount,
  removeConnections,
  startConnection,
  type ComposioToolkitInfo,
} from "./composio";

export type IntegrationStatus = "disconnected" | "pending" | "connected";

// 서버가 검증한 "내 정보" (토큰이 위조/만료됐으면 null)
export async function getVerifiedUser(convex: ConvexHttpClient): Promise<{ userId: Id<"users"> } | null> {
  try {
    const viewer = await convex.query(api.users.viewer, {});
    return viewer ? { userId: viewer.userId } : null;
  } catch {
    return null;
  }
}

// Convex에 상태 + 공식 앱 이름 + 로고 URL 기록 (비밀값이 있어야만 동작하는 서버 전용 함수 호출)
async function syncState(
  userId: Id<"users">,
  app: string,
  state: {
    status: IntegrationStatus;
    displayName?: string;
    logoUrl?: string;
    connectionId?: string;
    authUrl?: string;
  },
): Promise<void> {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  const secret = process.env.INTEGRATION_SYNC_SECRET;
  if (!url || !secret) throw new Error("INTEGRATION_SYNC_SECRET 또는 CONVEX URL이 설정되지 않았습니다.");
  const server = new Client(url); // 로그인 토큰 없이, 비밀값으로만 호출
  await server.mutation(api.integrations.serverSync, { secret, userId, appName: app, ...state });
}

// 내 현재 저장된 상태 조회
async function getStoredStatus(convex: ConvexHttpClient, app: string): Promise<IntegrationStatus> {
  const rows = await convex.query(api.integrations.list, {});
  return rows.find((r) => r.appName === app)?.status ?? "disconnected";
}

export type ConnectResult =
  | { status: "connected"; slug: string; displayName: string; logoUrl: string }
  | { status: "pending"; authUrl: string; slug: string; displayName: string; logoUrl: string };

// 연결 시작: 이미 연결돼 있으면 그대로, 아니면 로그인 링크를 만들어 공식 이름·로고와 함께 pending 으로 기록
export async function connectApp(
  convex: ConvexHttpClient,
  userId: Id<"users">,
  toolkit: ComposioToolkitInfo,
): Promise<ConnectResult> {
  const active = await findActiveAccount(userId, toolkit.slug);
  if (active) {
    await syncState(userId, toolkit.slug, {
      status: "connected",
      displayName: toolkit.name,
      logoUrl: toolkit.logoUrl,
      connectionId: active.id,
    });
    return { status: "connected", slug: toolkit.slug, displayName: toolkit.name, logoUrl: toolkit.logoUrl };
  }
  const { redirectUrl } = await startConnection(userId, toolkit.slug);
  await syncState(userId, toolkit.slug, {
    status: "pending",
    displayName: toolkit.name,
    logoUrl: toolkit.logoUrl,
    authUrl: redirectUrl,
  });
  void convex;
  return {
    status: "pending",
    authUrl: redirectUrl,
    slug: toolkit.slug,
    displayName: toolkit.name,
    logoUrl: toolkit.logoUrl,
  };
}

// 상태 새로고침: Composio에서 직접 확인한 결과로만 "connected"를 인정합니다.
export async function refreshStatus(
  convex: ConvexHttpClient,
  userId: Id<"users">,
  toolkit: ComposioToolkitInfo,
): Promise<IntegrationStatus> {
  const active = await findActiveAccount(userId, toolkit.slug);
  if (active) {
    await syncState(userId, toolkit.slug, {
      status: "connected",
      displayName: toolkit.name,
      logoUrl: toolkit.logoUrl,
      connectionId: active.id,
    });
    return "connected";
  }
  const stored = await getStoredStatus(convex, toolkit.slug);
  if (stored === "connected") {
    await syncState(userId, toolkit.slug, {
      status: "disconnected",
      displayName: toolkit.name,
      logoUrl: toolkit.logoUrl,
    });
    return "disconnected";
  }
  return stored;
}

// 연결 해제
export async function disconnectApp(userId: Id<"users">, appSlug: string): Promise<void> {
  await removeConnections(userId, appSlug);
  await syncState(userId, appSlug, { status: "disconnected" });
}
