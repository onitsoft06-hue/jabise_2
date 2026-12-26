// 외부 URL 호출 시 내부망/사설 IP 접근(SSRF 공격)을 차단하는 서버 전용 보안 도우미입니다.
//  - 커스텀 사이트 API 호출(call_custom_api)과 웹페이지 본문 읽기(web_research)에서 공통으로 사용합니다.
import dns from "dns/promises";
import net from "net";

// IPv4 주소가 사설망/루프백/링크로컬(클라우드 메타데이터 169.254.169.254 포함)인지 검사
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // AWS/GCP/Vercel 메타데이터 주소 차단
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // 멀티캐스트 및 예약 대역
  return false;
}

// IPv6 주소가 루프백/사설/링크로컬인지 검사
function isPrivateIPv6(ip: string): boolean {
  const norm = ip.toLowerCase();
  if (norm === "::" || norm === "::1") return true;
  if (norm.startsWith("fc") || norm.startsWith("fd")) return true; // Unique local
  if (norm.startsWith("fe8") || norm.startsWith("fe9") || norm.startsWith("fea") || norm.startsWith("feb")) {
    return true; // Link-local
  }
  if (norm.startsWith("::ffff:")) {
    const v4 = norm.slice("::ffff:".length);
    if (net.isIPv4(v4)) return isPrivateIPv4(v4);
  }
  return false;
}

function isPrivateIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIPv4(ip);
  if (kind === 6) return isPrivateIPv6(ip);
  return true;
}

// 외부 공개 https:// (또는 선택적 http://) URL인지 확인하고 DNS 해석 결과까지 검증합니다.
export async function assertSafeExternalUrl(
  rawUrl: string,
  options: { requireHttps?: boolean } = { requireHttps: true },
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("올바른 URL 주소 형식이 아닙니다.");
  }

  const requireHttps = options.requireHttps ?? true;
  if (requireHttps) {
    if (parsed.protocol !== "https:") {
      throw new Error("보안을 위해 https:// 주소만 허용됩니다.");
    }
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("http:// 또는 https:// 주소만 허용됩니다.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("URL 안에 계정 정보를 포함할 수 없습니다.");
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".")
  ) {
    throw new Error("로컬 또는 내부망 호스트에는 접근할 수 없습니다.");
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error("사설 IP 또는 내부망 주소에는 접근할 수 없습니다.");
    }
    return parsed;
  }

  // 도메인 이름을 실제 IP로 조회하여 내부망 IP로 우회(DNS Rebinding)하는 것을 차단합니다.
  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`도메인(${host})을 찾을 수 없습니다.`);
  }
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error("보안을 위해 내부망 IP로 연결되는 도메인에는 접근할 수 없습니다.");
  }

  return parsed;
}
