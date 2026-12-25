// 연동(통합) 서비스 로직: Composio 조회 결과를 Convex에 반영합니다.
// API 라우트와 AI 도구(connect_integration)가 함께 사용합니다.
import type { ConvexHttpClient } from "convex/browser";
import { ConvexHttpClient as Client } from "convex/browser";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { findActiveAccount, removeConnections, startConnection } from "./composio";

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

// Convex에 상태 기록 (비밀값이 있어야만 동작하는 서버 전용 함수 호출)
async function syncState(
  userId: Id<"users">,
  app: string,
  state: { status: IntegrationStatus; connectionId?: string; authUrl?: string },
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
  | { status: "connected" }
  | { status: "pending"; authUrl: string };

// 연결 시작: 이미 연결돼 있으면 그대로, 아니면 로그인 링크를 만들어 pending 으로 기록
export async function connectApp(convex: ConvexHttpClient, userId: Id<"users">, app: string): Promise<ConnectResult> {
  const active = await findActiveAccount(userId, app);
  if (active) {
    await syncState(userId, app, { status: "connected", connectionId: active.id });
    return { status: "connected" };
  }
  const { redirectUrl } = await startConnection(userId, app);
  await syncState(userId, app, { status: "pending", authUrl: redirectUrl });
  void convex; // (사용자 토큰은 상태 변경에 쓰지 않음)
  return { status: "pending", authUrl: redirectUrl };
}

// 상태 새로고침: Composio에서 직접 확인한 결과로만 "connected"를 인정합니다.
export async function refreshStatus(convex: ConvexHttpClient, userId: Id<"users">, app: string): Promise<IntegrationStatus> {
  const active = await findActiveAccount(userId, app);
  if (active) {
    await syncState(userId, app, { status: "connected", connectionId: active.id });
    return "connected";
  }
  const stored = await getStoredStatus(convex, app);
  if (stored === "connected") {
    // Composio에서 연결이 사라졌다면(해제/만료) 상태도 해제로 맞춥니다.
    await syncState(userId, app, { status: "disconnected" });
    return "disconnected";
  }
  return stored; // pending 이면 사용자가 로그인을 마칠 때까지 유지
}

// 연결 해제
export async function disconnectApp(userId: Id<"users">, app: string): Promise<void> {
  await removeConnections(userId, app);
  await syncState(userId, app, { status: "disconnected" });
}
