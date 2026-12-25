// POST /api/composio/disconnect  { app }  → 연결 해제 (또는 연결 대기 취소)
import { handleIntegrationRoute } from "@/lib/server/integrationRoute";
import { disconnectApp } from "@/lib/server/integrations";

export async function POST(req: Request) {
  return handleIntegrationRoute(req, async ({ userId, app }) => {
    await disconnectApp(userId, app);
    return { status: "disconnected" };
  });
}
