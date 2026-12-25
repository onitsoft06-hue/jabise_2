// POST /api/composio/connect  { app }  → OAuth 로그인 링크 발급 (또는 이미 연결됨)
import { handleIntegrationRoute } from "@/lib/server/integrationRoute";
import { connectApp } from "@/lib/server/integrations";

export async function POST(req: Request) {
  return handleIntegrationRoute(req, ({ convex, userId, app }) => connectApp(convex, userId, app));
}
