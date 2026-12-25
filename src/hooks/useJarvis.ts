"use client";
// 음성 훅 선택기: 어떤 음성 서비스를 쓸지 정합니다.
//  - 기본값: Gemini Live (무료 구간 사용 가능)
//  - .env.local 에 NEXT_PUBLIC_VOICE_PROVIDER=openai 를 넣으면 OpenAI Realtime 사용
//    (NEXT_PUBLIC_ 는 "공개 설정값"이라 브라우저에 노출돼도 안전합니다. 비밀키 아님)
import { useJarvisGemini } from "./useJarvisGemini";
import { useJarvisOpenAI } from "./useJarvisOpenAI";

export type { JarvisAnalysers, JarvisPhase, JarvisStatus } from "./jarvisTypes";

export const useJarvis =
  process.env.NEXT_PUBLIC_VOICE_PROVIDER === "openai" ? useJarvisOpenAI : useJarvisGemini;

