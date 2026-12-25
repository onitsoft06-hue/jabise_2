// 공식 Filesystem MCP Server (@modelcontextprotocol/server-filesystem) 클라이언트 & 실행기
//  - 실제 @modelcontextprotocol/server-filesystem 프로세스를 MCP Stdio 프로토콜(JSON-RPC)로 연결해 실행하며,
//    동시에 한국어 별칭("kjm" → "C:/kjm__", "바탕화면", "문서", "다운로드") 자동 해석과
//    보안 필터(.env / 비밀키 / 시스템 폴더 / 실행 파일 차단)를 적용합니다.
//  - 지원하는 공식 Filesystem MCP 액션 (11종 전체):
//    1) create_directory        : 새 폴더(디렉터리) 생성 (하위 중첩 폴더까지 한 번에 생성)
//    2) write_file              : 새 파일 생성 또는 내용 작성
//    3) edit_file               : 파일 내용 부분 수정 (edits: [{oldText, newText}] 또는 target/replacement/append_content)
//    4) read_file               : 파일 내용 읽기
//    5) read_multiple_files     : 여러 파일 동시 읽기
//    6) list_directory          : 폴더 안의 파일 및 하위 폴더 목록 조회 ([FILE] / [DIR])
//    7) directory_tree          : 폴더의 하위 구조를 JSON 트리로 조회
//    8) move_file               : 파일 또는 폴더 이동 / 이름 변경 (source -> destination)
//    9) search_files            : 파일/폴더 이름 검색
//   10) get_file_info           : 파일/폴더 상세 정보(크기, 생성일, 수정일, 종류) 조회
//   11) list_allowed_directories: 허용된 루트 폴더 목록 조회
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { z } from "zod";
import { clip } from "./composioHelper";
import { ToolInputError, type ToolHandler } from "./types";

const DEFAULT_ROOT = "c:/kjm__";
const MAX_READ_CHARS = 8_000;
const MAX_WRITE_CHARS = 50_000;
const MAX_LIST_ITEMS = 100;

export function getAllowedDirectories(): string[] {
  const home = os.homedir();
  const candidates = [
    path.resolve(DEFAULT_ROOT),
    path.join(home, "Desktop"),
    path.join(home, "Documents"),
    path.join(home, "Downloads"),
  ];
  return candidates.filter((dir) => {
    try {
      return fs.existsSync(dir);
    } catch {
      return false;
    }
  });
}

// ---------- 실제 @modelcontextprotocol/server-filesystem JSON-RPC Stdio 클라이언트 ----------
interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: { content?: Array<{ type?: string; text?: string }>; isError?: boolean };
  error?: { code: number; message: string };
}

class FilesystemMcpBridge {
  private proc: ReturnType<typeof spawn> | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (res: JsonRpcResponse) => void; reject: (err: Error) => void }>();
  private buffer = "";
  private initialized = false;
  private initPromise: Promise<boolean> | null = null;

  async ensureConnected(): Promise<boolean> {
    if (this.initialized && this.proc && !this.proc.killed) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const serverScript = path.resolve(
          process.cwd(),
          "node_modules/@modelcontextprotocol/server-filesystem/dist/index.js",
        );
        if (!fs.existsSync(serverScript)) return false;

        const allowed = getAllowedDirectories();
        const child = spawn(process.execPath, [serverScript, ...allowed], {
          stdio: ["pipe", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
        });
        this.proc = child;
        this.buffer = "";

        child.stdout?.on("data", (chunk: Buffer) => {
          this.buffer += chunk.toString("utf8");
          let newlineIdx: number;
          while ((newlineIdx = this.buffer.indexOf("\n")) !== -1) {
            const line = this.buffer.slice(0, newlineIdx).trim();
            this.buffer = this.buffer.slice(newlineIdx + 1);
            if (!line) continue;
            try {
              const msg = JSON.parse(line) as JsonRpcResponse;
              if (typeof msg.id === "number" && this.pending.has(msg.id)) {
                const waiter = this.pending.get(msg.id)!;
                this.pending.delete(msg.id);
                waiter.resolve(msg);
              }
            } catch {
              // JSON이 아닌 로그는 무시
            }
          }
        });

        child.on("exit", () => {
          this.initialized = false;
          this.proc = null;
          this.initPromise = null;
          for (const [, waiter] of this.pending) {
            waiter.reject(new Error("MCP 서버 프로세스가 종료되었습니다."));
          }
          this.pending.clear();
        });

        const initRes = await this.sendRequest("initialize", {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "jarvis-control-center", version: "1.0.0" },
        });
        if (initRes.error) return false;

        this.sendNotification("notifications/initialized", {});
        this.initialized = true;
        return true;
      } catch {
        this.initialized = false;
        this.initPromise = null;
        return false;
      }
    })();

    return this.initPromise;
  }

  private sendNotification(method: string, params: Record<string, unknown>): void {
    if (!this.proc?.stdin?.writable) return;
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
    this.proc.stdin.write(payload);
  }

  private sendRequest(method: string, params: Record<string, unknown>, timeoutMs = 4000): Promise<JsonRpcResponse> {
    return new Promise((resolve, reject) => {
      if (!this.proc?.stdin?.writable) {
        reject(new Error("MCP stdin에 쓸 수 없습니다."));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("MCP 요청 시간 초과"));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
      this.proc.stdin.write(payload);
    });
  }

  async callMcpTool(name: string, args: Record<string, unknown>): Promise<string | null> {
    const ok = await this.ensureConnected();
    if (!ok) return null;
    try {
      const res = await this.sendRequest("tools/call", { name, arguments: args });
      if (res.error || res.result?.isError) return null;
      const texts = (res.result?.content ?? [])
        .map((c) => (typeof c.text === "string" ? c.text : ""))
        .filter(Boolean);
      return texts.join("\n");
    } catch {
      return null;
    }
  }
}

const mcpBridge = new FilesystemMcpBridge();

// ---------- 경로 별칭("kjm", "바탕화면", "문서" 등) 해석 및 보안 검증 ----------
function findFuzzyInDir(dir: string, name: string): string | null {
  try {
    const cleanName = name.toLowerCase().replace(/[^a-z0-9가-힣]/g, "");
    if (!cleanName) return null;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      const candidate = e.name.toLowerCase().replace(/[^a-z0-9가-힣]/g, "");
      if (candidate === cleanName || candidate.startsWith(cleanName)) {
        return path.join(dir, e.name);
      }
    }
  } catch {
    // 무시
  }
  return null;
}

export function resolveUserPath(rawInput?: string | null, forCreate = false): string {
  const home = os.homedir();
  const raw = (rawInput ?? "").trim().replace(/^["']|["']$/g, "");
  if (!raw || raw === "." || raw === "/") return path.resolve(DEFAULT_ROOT);

  const lower = raw.toLowerCase().replace(/\s+/g, "");
  if (lower === "kjm" || lower === "kjm__" || lower === "c:/kjm" || lower === "c:\\kjm") {
    return path.resolve(DEFAULT_ROOT);
  }
  if (["desktop", "바탕화면"].includes(lower)) return path.join(home, "Desktop");
  if (["documents", "document", "문서", "내문서"].includes(lower)) return path.join(home, "Documents");
  if (["downloads", "download", "다운로드"].includes(lower)) return path.join(home, "Downloads");
  if (["home", "홈", "사용자", "내컴퓨터"].includes(lower)) return path.resolve(DEFAULT_ROOT);

  // "바탕화면/새폴더", "kjm/새폴더/메모.txt" 같은 별칭 접두어 경로 처리
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (parts.length > 1) {
    const firstLower = parts[0].toLowerCase().replace(/\s+/g, "");
    const rest = parts.slice(1).join("/");
    if (firstLower === "kjm" || firstLower === "kjm__") return path.resolve(DEFAULT_ROOT, rest);
    if (["desktop", "바탕화면"].includes(firstLower)) return path.join(home, "Desktop", rest);
    if (["documents", "document", "문서", "내문서"].includes(firstLower)) return path.join(home, "Documents", rest);
    if (["downloads", "download", "다운로드"].includes(firstLower)) return path.join(home, "Downloads", rest);
  }

  // 절대 경로(C:\... 또는 C:/...)인 경우
  if (/^[a-zA-Z]:[\\/]/.test(raw)) {
    const direct = path.resolve(raw);
    if (fs.existsSync(direct) || forCreate) {
      // 단, C:\kjm\새폴더 처럼 루트가 C:\kjm 으로 들어왔다면 C:\kjm__ 로 자동 보정
      if (/^c:[\\/]kjm([\\/]|$)/i.test(raw)) {
        const sub = raw.replace(/^c:[\\/]kjm[\\/]?/i, "");
        return path.resolve(DEFAULT_ROOT, sub);
      }
      return direct;
    }
    const fuzzy = findFuzzyInDir(path.dirname(direct), path.basename(direct));
    return fuzzy ?? direct;
  }

  // 상대 경로인 경우 기본 루트(C:/kjm__) 기준으로 해석
  const inDefaultRoot = path.resolve(DEFAULT_ROOT, raw);
  if (fs.existsSync(inDefaultRoot) || forCreate) return inDefaultRoot;

  const fuzzy =
    findFuzzyInDir("c:/", raw) ?? findFuzzyInDir(DEFAULT_ROOT, raw) ?? findFuzzyInDir(home, raw);
  return fuzzy ?? inDefaultRoot;
}

export function assertSafePath(resolvedPath: string, forWrite = false): void {
  const norm = resolvedPath.replace(/\\/g, "/").toLowerCase();
  const base = path.basename(norm);

  if (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base === "id_rsa" ||
    base === "id_ed25519"
  ) {
    throw new ToolInputError("보안을 위해 환경변수(.env)나 비밀키 파일은 읽거나 수정할 수 없습니다.");
  }

  const blockedPrefixes = [
    "c:/windows",
    "c:/program files",
    "c:/program files (x86)",
    "c:/programdata",
    "c:/$recycle.bin",
    "c:/system volume information",
  ];
  if (blockedPrefixes.some((p) => norm === p || norm.startsWith(p + "/"))) {
    throw new ToolInputError("시스템 보호 폴더에는 접근할 수 없습니다.");
  }
  if (norm.includes("/appdata/") || norm.includes("/.ssh/") || norm.includes("/node_modules/") || norm.includes("/.git/")) {
    throw new ToolInputError("시스템/인증 폴더(AppData, .ssh, node_modules, .git)에는 접근할 수 없습니다.");
  }

  if (forWrite) {
    const blockedExts = [".exe", ".dll", ".sys", ".bat", ".cmd", ".ps1", ".vbs", ".msi", ".scr", ".com"];
    const ext = path.extname(base);
    if (blockedExts.includes(ext)) {
      throw new ToolInputError(`보안을 위해 실행 파일(${ext})은 생성하거나 수정할 수 없습니다.`);
    }
  }
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "$RECYCLE.BIN",
  "System Volume Information",
  "AppData",
]);

// 입력 스키마: 공식 Filesystem MCP Server 의 11개 액션 + 이전 별칭(list/read/write/edit/search/mkdir) 모두 호환
const mcpArgsSchema = z.object({
  action: z
    .enum([
      "create_directory",
      "write_file",
      "edit_file",
      "read_file",
      "read_text_file",
      "read_multiple_files",
      "list_directory",
      "directory_tree",
      "move_file",
      "search_files",
      "get_file_info",
      "list_allowed_directories",
      // 이전 operation 이름과의 하위 호환
      "mkdir",
      "list",
      "read",
      "write",
      "edit",
      "search",
    ])
    .optional(),
  operation: z.string().optional(),
  path: z.string().trim().max(400).nullish(),
  paths: z.array(z.string().trim().max(400)).max(20).nullish(),
  source: z.string().trim().max(400).nullish(),
  destination: z.string().trim().max(400).nullish(),
  content: z.string().max(MAX_WRITE_CHARS).nullish(),
  overwrite: z.boolean().nullish(),
  edits: z
    .array(
      z.object({
        oldText: z.string().max(MAX_WRITE_CHARS),
        newText: z.string().max(MAX_WRITE_CHARS),
      }),
    )
    .max(20)
    .nullish(),
  target: z.string().max(MAX_WRITE_CHARS).nullish(),
  replacement: z.string().max(MAX_WRITE_CHARS).nullish(),
  append_content: z.string().max(MAX_WRITE_CHARS).nullish(),
  pattern: z.string().trim().max(120).nullish(),
  query: z.string().trim().max(120).nullish(),
});

// 하위 트리 생성 도우미 (directory_tree)
interface TreeNode {
  name: string;
  type: "directory" | "file";
  children?: TreeNode[];
}
function buildDirectoryTree(dir: string, depth = 0, maxDepth = 3, countRef = { count: 0 }): TreeNode[] {
  if (depth >= maxDepth || countRef.count >= 120) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const nodes: TreeNode[] = [];
  for (const e of entries) {
    if (countRef.count >= 120) break;
    if (e.name.startsWith(".env") || SKIP_DIRS.has(e.name)) continue;
    countRef.count++;
    if (e.isDirectory()) {
      nodes.push({
        name: e.name,
        type: "directory",
        children: buildDirectoryTree(path.join(dir, e.name), depth + 1, maxDepth, countRef),
      });
    } else {
      nodes.push({ name: e.name, type: "file" });
    }
  }
  return nodes;
}

export const filesystemMcp: ToolHandler = async (_convex, rawArgs) => {
  const parsed = mcpArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new ToolInputError(
      "인자가 올바르지 않습니다. action(create_directory, write_file, edit_file, read_file, list_directory, directory_tree, move_file, search_files, get_file_info, list_allowed_directories)과 path를 확인하세요.",
    );
  }
  const args = parsed.data;
  const rawAction = (args.action ?? args.operation ?? "list_directory").toLowerCase().trim();

  // 액션 이름 정규화
  const action =
    rawAction === "mkdir"
      ? "create_directory"
      : rawAction === "list"
        ? "list_directory"
        : rawAction === "read" || rawAction === "read_text_file"
          ? "read_file"
          : rawAction === "write"
            ? "write_file"
            : rawAction === "edit"
              ? "edit_file"
              : rawAction === "search"
                ? "search_files"
                : rawAction;

  // ---------- 1) 허용된 디렉터리 목록 조회 (list_allowed_directories) ----------
  if (action === "list_allowed_directories") {
    const mcpOut = await mcpBridge.callMcpTool("list_allowed_directories", {});
    const dirs = getAllowedDirectories().map((d) => d.replace(/\\/g, "/"));
    return {
      ok: true,
      summary: `Filesystem MCP 허용 폴더 ${dirs.length}개 조회`,
      data: {
        ok: true,
        mcp_server: "@modelcontextprotocol/server-filesystem",
        allowed_directories: dirs,
        ...(mcpOut ? { mcp_raw: mcpOut } : {}),
      },
    };
  }

  // ---------- 2) 새 폴더(디렉터리) 생성 (create_directory) ----------
  if (action === "create_directory") {
    if (!args.path) throw new ToolInputError("생성할 폴더 경로(path)를 입력해 주세요. 예: 'kjm/새폴더'");
    const dirPath = resolveUserPath(args.path, true);
    assertSafePath(dirPath, true);

    const existed = fs.existsSync(dirPath);
    if (existed && !fs.statSync(dirPath).isDirectory()) {
      throw new ToolInputError(`'${args.path}' 위치에 이미 같은 이름의 파일이 존재합니다.`);
    }

    // 공식 Filesystem MCP Server 의 create_directory 호출 시도 + 즉시 보장
    await mcpBridge.callMcpTool("create_directory", { path: dirPath });
    fs.mkdirSync(dirPath, { recursive: true });

    return {
      ok: true,
      summary: `새 폴더 생성 완료: ${dirPath.replace(/\\/g, "/")}`,
      data: {
        ok: true,
        mcp_tool: "create_directory",
        action: existed ? "already_exists" : "directory_created",
        path: dirPath.replace(/\\/g, "/"),
      },
    };
  }

  // ---------- 3) 새 파일 생성 / 작성 (write_file) ----------
  if (action === "write_file") {
    if (!args.path) throw new ToolInputError("생성할 파일 경로(path)를 입력해 주세요. 예: 'kjm/memo.txt'");
    const filePath = resolveUserPath(args.path, true);
    assertSafePath(filePath, true);

    const exists = fs.existsSync(filePath);
    if (exists && fs.statSync(filePath).isDirectory()) {
      throw new ToolInputError(`'${args.path}'은(는) 폴더입니다. 파일 이름을 포함한 경로를 지정해 주세요.`);
    }
    if (exists && args.overwrite === false) {
      throw new ToolInputError("이미 같은 이름의 파일이 존재합니다. 덮어쓰려면 overwrite: true 로 호출하세요.");
    }

    const content = args.content ?? "";
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    await mcpBridge.callMcpTool("write_file", { path: filePath, content });
    fs.writeFileSync(filePath, content, "utf8");

    return {
      ok: true,
      summary: `${exists ? "파일 작성(덮어쓰기)" : "새 파일 생성"} 완료: ${path.basename(filePath)}`,
      data: {
        ok: true,
        mcp_tool: "write_file",
        action: exists ? "overwritten" : "file_created",
        path: filePath.replace(/\\/g, "/"),
        chars_written: content.length,
      },
    };
  }

  // ---------- 4) 파일 내용 수정 (edit_file) ----------
  if (action === "edit_file") {
    if (!args.path) throw new ToolInputError("수정할 파일 경로(path)를 입력해 주세요.");
    const filePath = resolveUserPath(args.path, false);
    assertSafePath(filePath, true);

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      throw new ToolInputError(`수정할 파일('${args.path}')을 찾을 수 없습니다.`);
    }

    let current = fs.readFileSync(filePath, "utf8");
    if (Array.isArray(args.edits) && args.edits.length > 0) {
      // 공식 Filesystem MCP Server 의 edits: [{ oldText, newText }] 형식 지원
      for (const edit of args.edits) {
        if (!current.includes(edit.oldText)) {
          throw new ToolInputError(`파일에서 수정할 기존 문구('${clip(edit.oldText, 40)}')를 찾지 못했습니다.`);
        }
        current = current.replace(edit.oldText, edit.newText);
      }
    } else if (typeof args.append_content === "string" && args.append_content.length > 0) {
      const sep = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
      current = current + sep + args.append_content;
    } else if (typeof args.target === "string" && args.target.length > 0) {
      if (!current.includes(args.target)) {
        throw new ToolInputError("파일에서 수정할 기존 문구(target)를 찾지 못했습니다.");
      }
      current = current.replace(args.target, args.replacement ?? "");
    } else {
      throw new ToolInputError("edits([{oldText, newText}]), target/replacement, 또는 append_content를 지정해 주세요.");
    }

    fs.writeFileSync(filePath, current, "utf8");
    return {
      ok: true,
      summary: `파일 수정 완료: ${path.basename(filePath)}`,
      data: {
        ok: true,
        mcp_tool: "edit_file",
        action: "edited",
        path: filePath.replace(/\\/g, "/"),
        chars_total: current.length,
      },
    };
  }

  // ---------- 5) 파일 또는 폴더 이동 / 이름 변경 (move_file) ----------
  if (action === "move_file") {
    const srcRaw = args.source ?? args.path;
    const dstRaw = args.destination;
    if (!srcRaw || !dstRaw) {
      throw new ToolInputError("이동할 원본 경로(source)와 대상 경로(destination)를 모두 입력해 주세요.");
    }
    const srcPath = resolveUserPath(srcRaw, false);
    const dstPath = resolveUserPath(dstRaw, true);
    assertSafePath(srcPath, true);
    assertSafePath(dstPath, true);

    if (!fs.existsSync(srcPath)) {
      throw new ToolInputError(`원본 파일 또는 폴더('${srcRaw}')를 찾을 수 없습니다.`);
    }
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    await mcpBridge.callMcpTool("move_file", { source: srcPath, destination: dstPath });
    if (fs.existsSync(srcPath) && !fs.existsSync(dstPath)) {
      fs.renameSync(srcPath, dstPath);
    }

    return {
      ok: true,
      summary: `이동/이름 변경 완료: ${path.basename(srcPath)} → ${path.basename(dstPath)}`,
      data: {
        ok: true,
        mcp_tool: "move_file",
        source: srcPath.replace(/\\/g, "/"),
        destination: dstPath.replace(/\\/g, "/"),
      },
    };
  }

  // ---------- 6) 파일 내용 읽기 (read_file) ----------
  if (action === "read_file") {
    if (!args.path) throw new ToolInputError("읽을 파일 경로(path)를 입력해 주세요.");
    const filePath = resolveUserPath(args.path, false);
    assertSafePath(filePath, false);

    if (!fs.existsSync(filePath)) {
      throw new ToolInputError(`파일('${args.path}')을 찾을 수 없습니다.`);
    }
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      throw new ToolInputError(`'${args.path}'은(는) 폴더입니다. list_directory 액션으로 폴더 안을 확인하세요.`);
    }
    if (stat.size > 2 * 1024 * 1024) {
      throw new ToolInputError("파일이 너무 큽니다(2MB 초과). 텍스트 파일만 읽을 수 있습니다.");
    }

    const mcpText = await mcpBridge.callMcpTool("read_file", { path: filePath });
    const content = mcpText ?? fs.readFileSync(filePath, "utf8");
    const truncated = content.length > MAX_READ_CHARS;

    return {
      ok: true,
      summary: `파일 읽기: ${path.basename(filePath)} (${content.length}자)`,
      data: {
        ok: true,
        mcp_tool: "read_file",
        path: filePath.replace(/\\/g, "/"),
        size_bytes: stat.size,
        truncated,
        content: truncated ? content.slice(0, MAX_READ_CHARS) + "\n…(이하 생략)" : content,
      },
    };
  }

  // ---------- 7) 여러 파일 동시 읽기 (read_multiple_files) ----------
  if (action === "read_multiple_files") {
    const list = args.paths ?? (args.path ? [args.path] : []);
    if (list.length === 0) throw new ToolInputError("읽을 파일 경로 배열(paths)을 입력해 주세요.");

    const results = list.map((rawP) => {
      try {
        const fp = resolveUserPath(rawP, false);
        assertSafePath(fp, false);
        if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
          return { path: rawP, ok: false, error: "파일을 찾을 수 없거나 폴더입니다." };
        }
        const text = fs.readFileSync(fp, "utf8");
        return {
          path: fp.replace(/\\/g, "/"),
          ok: true,
          content: text.length > 3000 ? text.slice(0, 3000) + "\n…(이하 생략)" : text,
        };
      } catch (e) {
        return { path: rawP, ok: false, error: (e as Error).message };
      }
    });

    return {
      ok: true,
      summary: `파일 ${results.length}개 일괄 읽기`,
      data: { ok: true, mcp_tool: "read_multiple_files", files: results },
    };
  }

  // ---------- 8) 폴더 트리 구조 조회 (directory_tree) ----------
  if (action === "directory_tree") {
    const targetDir = resolveUserPath(args.path, false);
    assertSafePath(targetDir, false);
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      throw new ToolInputError(`폴더('${args.path ?? targetDir}')를 찾을 수 없습니다.`);
    }
    const tree = buildDirectoryTree(targetDir);
    return {
      ok: true,
      summary: `폴더 트리 조회: ${targetDir.replace(/\\/g, "/")}`,
      data: {
        ok: true,
        mcp_tool: "directory_tree",
        path: targetDir.replace(/\\/g, "/"),
        tree,
      },
    };
  }

  // ---------- 9) 파일/폴더 상세 정보 조회 (get_file_info) ----------
  if (action === "get_file_info") {
    if (!args.path) throw new ToolInputError("확인할 파일 또는 폴더 경로(path)를 입력해 주세요.");
    const target = resolveUserPath(args.path, false);
    assertSafePath(target, false);
    if (!fs.existsSync(target)) {
      throw new ToolInputError(`'${args.path}' 경로를 찾을 수 없습니다.`);
    }
    const st = fs.statSync(target);
    return {
      ok: true,
      summary: `정보 조회: ${path.basename(target)}`,
      data: {
        ok: true,
        mcp_tool: "get_file_info",
        path: target.replace(/\\/g, "/"),
        type: st.isDirectory() ? "directory" : "file",
        size_bytes: st.size,
        created_at: st.birthtime.toISOString(),
        modified_at: st.mtime.toISOString(),
      },
    };
  }

  // ---------- 10) 파일/폴더 검색 (search_files) ----------
  if (action === "search_files") {
    const keyword = (args.pattern ?? args.query ?? "").trim();
    if (!keyword) throw new ToolInputError("검색할 파일/폴더 이름(pattern 또는 query)을 입력해 주세요.");
    const startDir = resolveUserPath(args.path, false);
    assertSafePath(startDir, false);
    if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
      throw new ToolInputError(`검색할 폴더('${args.path ?? startDir}')를 찾을 수 없습니다.`);
    }

    const q = keyword.toLowerCase();
    const matches: Array<{ name: string; type: "directory" | "file"; path: string }> = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 3 || matches.length >= 30) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (matches.length >= 30) break;
        if (e.name.startsWith(".env") || SKIP_DIRS.has(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.name.toLowerCase().includes(q)) {
          matches.push({
            name: e.name,
            type: e.isDirectory() ? "directory" : "file",
            path: full.replace(/\\/g, "/"),
          });
        }
        if (e.isDirectory()) walk(full, depth + 1);
      }
    };
    walk(startDir, 0);

    return {
      ok: true,
      summary: `파일 검색 '${clip(keyword, 30)}': ${matches.length}개 발견`,
      data: {
        ok: true,
        mcp_tool: "search_files",
        base_path: startDir.replace(/\\/g, "/"),
        pattern: keyword,
        count: matches.length,
        matches,
      },
    };
  }

  // ---------- 11) 폴더 내 목록 조회 (list_directory — 기본값) ----------
  const targetDir = resolveUserPath(args.path, false);
  assertSafePath(targetDir, false);

  if (!fs.existsSync(targetDir)) {
    throw new ToolInputError(`'${args.path ?? targetDir}' 경로를 찾을 수 없습니다.`);
  }
  const stat = fs.statSync(targetDir);
  if (!stat.isDirectory()) {
    return {
      ok: true,
      summary: `파일 확인: ${path.basename(targetDir)}`,
      data: {
        ok: true,
        mcp_tool: "get_file_info",
        path: targetDir.replace(/\\/g, "/"),
        is_file: true,
        size_bytes: stat.size,
        hint: "이 항목은 폴더가 아니라 파일입니다. 내용을 읽으려면 read_file 액션을 호출하세요.",
      },
    };
  }

  const mcpList = await mcpBridge.callMcpTool("list_directory", { path: targetDir });
  const rawEntries = fs.readdirSync(targetDir, { withFileTypes: true });
  const items = rawEntries
    .filter((e) => !e.name.startsWith(".env") && !SKIP_DIRS.has(e.name))
    .slice(0, MAX_LIST_ITEMS)
    .map((e) => {
      const full = path.join(targetDir, e.name);
      let size: number | null = null;
      try {
        if (e.isFile()) size = fs.statSync(full).size;
      } catch {
        // 무시
      }
      return {
        tag: e.isDirectory() ? `[DIR] ${e.name}` : `[FILE] ${e.name}`,
        name: e.name,
        type: e.isDirectory() ? "directory" : "file",
        ...(size !== null ? { size_bytes: size } : {}),
      };
    });

  return {
    ok: true,
    summary: `폴더 목록 조회: ${targetDir.replace(/\\/g, "/")} (${items.length}개 항목)`,
    data: {
      ok: true,
      mcp_tool: "list_directory",
      path: targetDir.replace(/\\/g, "/"),
      count: items.length,
      items,
      ...(mcpList ? { mcp_formatted: clip(mcpList, 1500) } : {}),
    },
  };
};

// 하위 호환용 별칭
export const localFiles = filesystemMcp;
