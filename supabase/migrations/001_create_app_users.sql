-- 001_create_app_users.sql
-- 목적: Jarvis Control Center에 가입/로그인한 사용자 현황을 Supabase에서 볼 수 있게 하는 표입니다.
-- 실행 방법: Supabase 대시보드 > SQL Editor 에 이 파일 내용을 붙여넣고 [Run] 을 누르세요.
--
-- 보안 원칙
--  * 비밀번호는 이 표에 절대 저장하지 않습니다. (비밀번호는 Convex에 해시되어 저장됨)
--  * RLS(행 단위 보안)를 켜고 정책을 하나도 만들지 않습니다.
--    → 공개용 키(anon/authenticated)로는 읽기/쓰기가 모두 막히고,
--      서버 전용 키(service_role)를 가진 우리 서버만 접근할 수 있습니다.

create table if not exists public.app_users (
  -- Convex 쪽 사용자 고유 id (이 값으로 같은 사용자를 구분합니다)
  convex_user_id text primary key,
  -- 로그인 아이디
  username text not null,
  -- 가입 시각 (Convex에 기록된 가입 시각)
  created_at timestamptz not null default now(),
  -- 마지막 로그인(접속) 시각
  last_login_at timestamptz not null default now(),
  -- 로그인(접속) 횟수
  login_count integer not null default 1 check (login_count >= 0)
);

comment on table public.app_users is 'Jarvis Control Center 사용자 현황 (Convex 미러링). 비밀번호 없음.';

-- 행 단위 보안 켜기 + 공개 키 권한 회수
alter table public.app_users enable row level security;
revoke all on table public.app_users from anon, authenticated;

-- 로그인 기록 함수: 처음이면 새로 추가, 이미 있으면 마지막 로그인 시각과 횟수만 갱신
create or replace function public.record_login(
  p_convex_user_id text,
  p_username text,
  p_created_at timestamptz
)
returns void
language sql
security invoker
set search_path = public
as $$
  insert into public.app_users (convex_user_id, username, created_at, last_login_at, login_count)
  values (p_convex_user_id, p_username, coalesce(p_created_at, now()), now(), 1)
  on conflict (convex_user_id) do update
    set username = excluded.username,
        last_login_at = now(),
        login_count = public.app_users.login_count + 1;
$$;

-- 이 함수는 서버 전용 키(service_role)만 실행할 수 있습니다.
revoke all on function public.record_login(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_login(text, text, timestamptz) to service_role;

