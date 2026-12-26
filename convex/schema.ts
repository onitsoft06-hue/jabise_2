// 데이터베이스 테이블 정의 파일입니다.
// 모든 사용자 데이터 테이블에는 userId와 "by_user..." 인덱스가 있어서
// (1) 내 데이터만 빠르게 조회하고 (2) 다른 사용자의 데이터와 섞이지 않도록 합니다.
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // 앱 사용자 테이블: 아이디/비밀번호는 인증 컴포넌트가 따로 안전하게 보관하므로
  // 여기에는 가입 시각만 저장합니다.
  users: defineTable({
    createdAt: v.number(),
  }),

  // 1) 할 일 목록
  todos: defineTable({
    userId: v.id("users"),
    title: v.string(),
    dueDate: v.optional(v.string()), // 예: "2026-11-20"
    completed: v.boolean(),
    createdAt: v.number(),
  }).index("by_user", ["userId", "createdAt"]),

  // 2) 장기 기억 (Jarvis가 기억하는 사용자 정보)
  //    value는 서버에서 AES-256-GCM으로 암호화된 문자열이 저장됩니다.
  memories: defineTable({
    userId: v.id("users"),
    category: v.union(
      v.literal("preference"), // 선호
      v.literal("profile"), // 프로필 (이름 등)
      v.literal("fact"), // 사실
    ),
    key: v.string(),
    value: v.string(), // 암호화된 값 ("v1:iv:cipher")
    updatedAt: v.number(),
  })
    .index("by_user", ["userId", "updatedAt"])
    .index("by_user_key", ["userId", "key"]),

  // 3) 외부 서비스 연동 상태
  //    appName: Composio toolkit slug (gmail, notion, discord, figma ...). 서버에서 실제 존재 여부를 검증합니다.
  //    displayName / logoUrl: 화면의 Integrations Dock 에 동적으로 표시할 공식 앱 이름과 로고 이미지 주소
  //    authUrl: 연결 대기(pending) 중일 때만 저장되는 OAuth 로그인 링크 (연결되면 삭제)
  integrations: defineTable({
    userId: v.id("users"),
    appName: v.string(),
    displayName: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    status: v.union(
      v.literal("disconnected"),
      v.literal("pending"),
      v.literal("connected"),
    ),
    connectionId: v.optional(v.string()),
    authUrl: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_app", ["userId", "appName"]),

  // 4) 시스템 활동 로그
  activities: defineTable({
    userId: v.id("users"),
    actionType: v.string(),
    description: v.string(),
    status: v.union(
      v.literal("success"),
      v.literal("error"),
      v.literal("pending"),
    ),
    timestamp: v.number(),
  }).index("by_user", ["userId", "timestamp"]),

  // 5) 대화 기록 (content는 3단계에서 암호화하여 저장합니다)
  messages: defineTable({
    userId: v.id("users"),
    role: v.union(
      v.literal("user"),
      v.literal("assistant"),
      v.literal("system"),
    ),
    content: v.string(),
    timestamp: v.number(),
  }).index("by_user", ["userId", "timestamp"]),

  // 6) 확인 대기 중인 작업 (예: 메일 발송 초안, 외부 사이트 예매/변경 요청)
  //    사용자가 "네, 보내줘/진행해줘"라고 확인해야만 실행됩니다. 내용(payload)은 암호화되어 저장되고 10분 뒤 만료됩니다.
  pendingActions: defineTable({
    userId: v.id("users"),
    kind: v.string(), // 예: "gmail_send", "universal_run", "custom_api_call"
    summary: v.string(), // 사람이 읽을 수 있는 요약(민감 내용 제외)
    payload: v.string(), // 암호화된 JSON
    createdAt: v.number(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
  }).index("by_user", ["userId", "createdAt"]),

  // 7) 사용자가 직접 등록한 외부 사이트 도메인 & 암호화 API 키 금고
  //    encryptedApiKey 는 AES-256-GCM(userId AAD 결합)으로 암호화되어 저장되며 브라우저나 AI 프롬프트에 원문이 절대 노출되지 않습니다.
  customApis: defineTable({
    userId: v.id("users"),
    slug: v.string(), // 짧은 식별자 (예: "kobis_movie", "my_ticket_site")
    name: v.string(), // 표시 이름 (예: "영화진흥위원회 KOBIS", "내 영화 예매 API")
    baseUrl: v.string(), // 허용 도메인 루트 (예: "https://www.kobis.or.kr") — 이 도메인 밖으로는 키가 절대 전송되지 않음
    authType: v.union(
      v.literal("bearer"), // Authorization: Bearer <key>
      v.literal("header"), // <authHeaderName>: <key> (기본 X-API-Key)
      v.literal("query"), // URL 쿼리 ?<authHeaderName>=<key> (기본 api_key)
      v.literal("none"), // 공개 API (키 없음)
    ),
    authHeaderName: v.optional(v.string()), // header 이름 또는 query 파라미터 이름
    encryptedApiKey: v.optional(v.string()), // AES-256-GCM 암호문 ("v1:iv:cipher")
    keyHint: v.optional(v.string()), // 화면 확인용 마스킹 힌트 (예: "••••9a2f")
    description: v.optional(v.string()), // AI가 참고할 엔드포인트/사용법 설명
    updatedAt: v.number(),
  })
    .index("by_user", ["userId", "updatedAt"])
    .index("by_user_slug", ["userId", "slug"]),
});
