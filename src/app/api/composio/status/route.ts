// POST /api/composio/status  { app }  → Composio에서 연결 상태를 직접 확인하고 Convex에 반영
import { handleIntegrationRoute } from "@/lib/server/integrationRoute";
import { refreshStatus } from "@/lib/server/integrations";

export async function POST(req: Request) {
  return handleIntegrationRoute(req, async ({ convex, userId, toolkit }) => ({
    status: await refreshStatus(convex, userId, toolkit),
  }));
}
