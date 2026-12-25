// 음성 훅(OpenAI / Gemini)이 공통으로 쓰는 타입 모음

// 화면에 표시되는 상태 값
export type JarvisPhase = "idle" | "connecting" | "listening" | "thinking" | "speaking";
export type JarvisStatus = JarvisPhase | "paused";

// 파형 시각화가 읽어갈 오디오 분석기(마이크 / Jarvis 음성)
export interface JarvisAnalysers {
  mic: AnalyserNode | null;
  out: AnalyserNode | null;
}

