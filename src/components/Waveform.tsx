"use client";
// Waveform: 마이크/Jarvis 음성 크기에 반응해 움직이는 막대 파형 (canvas)
import { MutableRefObject, useEffect, useRef } from "react";
import type { JarvisAnalysers, JarvisStatus } from "@/hooks/useJarvis";

const BARS = 48; // 막대 개수

export function Waveform({
  analysersRef,
  status,
}: {
  analysersRef: MutableRefObject<JarvisAnalysers>;
  status: JarvisStatus;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // 애니메이션 루프가 항상 "최신 상태"를 읽도록 ref에 보관합니다.
  const statusRef = useRef<JarvisStatus>(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const data = new Uint8Array(128); // 주파수 데이터를 담을 배열
    let raf = 0;

    const draw = (time: number) => {
      // 화면 배율(DPR)에 맞춰 선명하게 그리기
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const st = statusRef.current;
      // Jarvis가 말할 땐 스피커 음성, 그 외엔 마이크 음성. 일시정지/대기 땐 분석 안 함.
      const analyser =
        st === "speaking"
          ? analysersRef.current.out
          : st === "listening" || st === "thinking"
            ? analysersRef.current.mic
            : null;
      if (analyser) analyser.getByteFrequencyData(data);

      const speaking = st === "speaking";
      const color = speaking ? "52, 211, 153" : "34, 211, 238"; // 에메랄드 / 시안
      const gap = 4;
      const barWidth = Math.max(2, (w - gap * (BARS - 1)) / BARS);

      for (let i = 0; i < BARS; i++) {
        // 가운데가 낮은 주파수가 되도록 좌우 대칭으로 배치
        const distanceFromCenter = Math.abs(i - (BARS - 1) / 2) / ((BARS - 1) / 2);
        const bin = Math.floor(distanceFromCenter * 60);
        const level = analyser ? data[bin] / 255 : 0;
        // 대기 상태에서도 잔잔하게 숨 쉬는 효과
        const idle = 0.05 + 0.04 * Math.sin(time / 500 + i * 0.5);
        const amp = st === "paused" ? 0.03 : Math.max(idle, level);
        const barHeight = Math.max(4, amp * h * 0.9);
        const x = i * (barWidth + gap);
        const y = (h - barHeight) / 2;

        ctx.fillStyle = `rgba(${color}, ${0.35 + amp * 0.65})`;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, barWidth / 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [analysersRef]);

  return <canvas ref={canvasRef} className="h-28 w-full" aria-hidden="true" />;
}

