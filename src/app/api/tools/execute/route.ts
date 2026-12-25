// POST /api/tools/execute
// Jarvis가 호출한 도구(함수, Filesystem MCP 포함)를 "로그인한 사용자 권한으로" 서버에서 실행합니다.
// 실제 실행/활동 로그 기록은 공용 함수 executeTool 이 담당합니다.
import { NextResponse } from "next/server";
import { getAuthedConvex } from "@/lib/server/convexAuth";
import { executeTool, ToolAuthError, UnknownToolError } from "@/lib/server/tools/run";

export async function POST(req: Request) {
  // 1) 로그인 확인
  const convex = getAuthedConvex(req);
  if (!convex) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  // 요청 본문 해석: { name: "manage_todos", arguments: "{...}" 또는 {...} }
  let name: string;
  let rawArgs: unknown;
  try {
    const body = (await req.json()) as { name?: unknown; arguments?: unknown };
    if (typeof body.name !== "string" || body.name.length > 100) throw new Error("bad name");
    name = body.name;
    rawArgs = typeof body.arguments === "string" ? JSON.parse(body.arguments || "{}") : (body.arguments ?? {});
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }

  // 2) 실행
  try {
    const output = await executeTool(convex, name, rawArgs);
    // OpenAI/Gemini에는 문자열로 돌려줘야 합니다.
    return NextResponse.json({ output });
  } catch (err) {
    if (err instanceof UnknownToolError) {
      return NextResponse.json({ error: "알 수 없는 도구입니다." }, { status: 400 });
    }
    if (err instanceof ToolAuthError) {
      return NextResponse.json({ error: "인증이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 });
    }
    console.error("도구 실행 API 오류:", err);
    return NextResponse.json({ error: "도구 실행 중 오류가 발생했습니다." }, { status: 500 });
  }
}
