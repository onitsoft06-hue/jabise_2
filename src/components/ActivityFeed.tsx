"use client";
// System Activity Feed: 시스템이 수행한 모든 작업을 실시간으로 보여주는 로그
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";

const STATUS_STYLE = {
  success: "bg-emerald-400",
  error: "bg-red-400",
  pending: "animate-pulse bg-amber-400",
} as const;

// 타임스탬프(숫자)를 "오후 10:31:57" 같은 시각 문자열로 변환
function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("ko-KR");
}

export function ActivityFeed() {
  const activities = useQuery(api.activities.list);

  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.25em] text-jarvis-cyan">SYSTEM ACTIVITY</h2>
        <span className="text-xs text-slate-400">최근 50건</span>
      </div>
      <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-1 font-mono text-xs">
        {activities === undefined && <li className="text-slate-500">불러오는 중...</li>}
        {activities?.length === 0 && <li className="text-slate-500">아직 활동 기록이 없습니다.</li>}
        {activities?.map((a) => (
          <li key={a._id} className="flex items-start gap-2 rounded-md bg-white/[0.03] px-2.5 py-1.5">
            <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${STATUS_STYLE[a.status]}`} />
            <div className="min-w-0 flex-1">
              <p className="break-words text-slate-200">{a.description}</p>
              <p className="text-[10px] text-slate-500">
                {a.actionType} · {formatTime(a.timestamp)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

