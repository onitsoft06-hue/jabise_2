"use client";
// 로그인 후 보이는 Control Center 전체 레이아웃
//  - 왼쪽(넓게): 음성 코어(파형/버튼/대화 기록) + 활동 피드
//  - 오른쪽: 연동 도크 / 할 일 / 기억 금고
import { TopBar } from "@/components/TopBar";
import { VoiceCore } from "@/components/VoiceCore";
import { TodoMatrix } from "@/components/TodoMatrix";
import { MemoryVault } from "@/components/MemoryVault";
import { ActivityFeed } from "@/components/ActivityFeed";
import { IntegrationsDock } from "@/components/IntegrationsDock";
import { useSupabaseLoginSync } from "@/hooks/useSupabaseLoginSync";

export function Dashboard() {
  // 로그인 후 한 번, Supabase 사용자 현황에 접속 기록을 남깁니다.
  useSupabaseLoginSync();

  return (
    <div className="flex flex-1 flex-col gap-4 p-4">
      <TopBar />

      <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 왼쪽 열 */}
        <div className="flex flex-col gap-4 lg:col-span-7">
          <VoiceCore />
          <ActivityFeed />
        </div>

        {/* 오른쪽 열 */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          <IntegrationsDock />
          <TodoMatrix />
          <MemoryVault />
        </div>
      </div>
    </div>
  );
}
