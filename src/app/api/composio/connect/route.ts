// POST /api/composio/connect  { app }  → OAuth 로그인 링크 발급 (공식 이름·로고와 함께 Convex 기록)
import { handleIntegrationRoute } from "@/lib/server/integrationRoute";
import { connectApp } from "@/lib/server/integrations";

export async function POST(req: Request) {
  return handleIntegrationRoute(req, ({ convex, userId, toolkit }) => connectApp(convex, userId, toolkit));
}
