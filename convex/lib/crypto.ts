// 민감한 데이터(기억 값 등)를 DB에 저장하기 전에 암호화하고, 읽을 때 복호화하는 도구입니다.
// - 알고리즘: AES-256-GCM (암호화 + 변조 감지)
// - 키: Convex 환경변수 DATA_ENCRYPTION_KEY (서버에만 존재, 브라우저로 나가지 않음)
// - userId를 "추가 인증 데이터(AAD)"로 묶어서, 다른 사용자의 암호문을 복사해 붙여도 복호화되지 않습니다.

const VERSION = "v1";

// 바이트 배열 ↔ base64 문자열 변환
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// 환경변수에서 32바이트 키를 읽어 암호화 키 객체로 만듭니다.
async function importKey(): Promise<CryptoKey> {
  const raw = process.env.DATA_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error("DATA_ENCRYPTION_KEY 환경변수가 설정되지 않았습니다.");
  }
  const keyBytes = base64ToBytes(raw);
  if (keyBytes.length !== 32) {
    throw new Error("DATA_ENCRYPTION_KEY는 base64로 인코딩된 32바이트여야 합니다.");
  }
  // 모두 0인 키(생성 실패)는 안전하지 않으므로 거부합니다.
  if (keyBytes.every((b) => b === 0)) {
    throw new Error("DATA_ENCRYPTION_KEY가 안전하지 않습니다(전부 0). 새 키를 생성하세요.");
  }
  return await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// 평문 → "v1:<iv>:<암호문>" 문자열
export async function encryptText(plain: string, userId: string): Promise<string> {
  const key = await importKey();
  const iv = crypto.getRandomValues(new Uint8Array(12)); // 매번 새로운 12바이트 난수
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(userId) },
    key,
    encoder.encode(plain),
  );
  return `${VERSION}:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipher))}`;
}

// "v1:<iv>:<암호문>" → 평문 (키/사용자/내용이 하나라도 다르면 에러)
export async function decryptText(stored: string, userId: string): Promise<string> {
  const [version, ivB64, cipherB64] = stored.split(":");
  if (version !== VERSION || !ivB64 || !cipherB64) {
    throw new Error("지원하지 않는 암호문 형식입니다.");
  }
  const key = await importKey();
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(ivB64), additionalData: encoder.encode(userId) },
    key,
    base64ToBytes(cipherB64),
  );
  return decoder.decode(plain);
}

