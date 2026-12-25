// POST /api/dev/ensure-convex
// 개발 환경(localhost)에서 Convex 로컬 데이터베이스 서버(포트 3210)가 꺼져 있을 때,
// 화면이 "INITIALIZING..."에서 멈추지 않도록 Next.js 서버가 자동으로 `npx convex dev`를 백그라운드에서 켜주는 자가 복구 API입니다.
import { spawn } from "child_process";
import net from "net";
import { NextResponse } from "next/server";

let startingAt = 0;

// 로컬 포트(3210)가 열려 있는지 1초 안에 확인
function isPortOpen(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(1000);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

export async function POST() {
  // 개발 환경에서만 동작
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: true, status: "production" });
  }

  const alreadyUp = await isPortOpen(3210);
  if (alreadyUp) {
    return NextResponse.json({ ok: true, status: "running" });
  }

  // 중복 실행 방지 (최근 15초 이내에 이미 시작 요청을 보냈다면 대기)
  const now = Date.now();
  if (now - startingAt < 15_000) {
    return NextResponse.json({ ok: true, status: "starting" });
  }
  startingAt = now;

  try {
    const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
    const child = spawn(npxCmd, ["convex", "dev"], {
      cwd: process.cwd(),
      detached: true,
      stdio: "ignore",
      shell: false,
      windowsHide: true,
    });
    child.unref();
    return NextResponse.json({ ok: true, status: "spawned" });
  } catch (err) {
    console.error("Convex 개발 서버 자동 시작 실패:", err);
    return NextResponse.json({ ok: false, status: "failed" }, { status: 500 });
  }
}
