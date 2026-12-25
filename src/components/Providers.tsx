"use client";
// Convex 클라이언트 + 인증 상태를 앱 전체에 제공하는 컴포넌트입니다.
import { ReactNode } from "react";
import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";

// NEXT_PUBLIC_CONVEX_URL 은 "공개 주소"라 노출돼도 안전합니다. (비밀키 아님)
const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConvexAuthProvider
      client={convex}
      api={{
        refreshSession: api.auth.refreshSession,
        signOut: api.auth.signOut,
        isAuthenticated: api.auth.isAuthenticated,
      }}
    >
      {children}
    </ConvexAuthProvider>
  );
}

