"use client";
// Long-Term Memory Vault: Jarvis가 기억하는 정보를 키-값 카드로 보여줍니다.
// (직접 추가/삭제도 가능 — 서버에서 값이 암호화되어 저장됩니다)
import { FormEvent, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Category = "preference" | "profile" | "fact";

const CATEGORY_LABEL: Record<Category, string> = {
  profile: "프로필",
  preference: "선호",
  fact: "사실",
};
const CATEGORY_STYLE: Record<Category, string> = {
  profile: "bg-cyan-500/10 text-cyan-300",
  preference: "bg-emerald-500/10 text-emerald-300",
  fact: "bg-violet-500/10 text-violet-300",
};

export function MemoryVault() {
  const memories = useQuery(api.memories.list);
  const upsert = useMutation(api.memories.upsert);
  const remove = useMutation(api.memories.remove);
  const logActivity = useMutation(api.activities.log);

  const [category, setCategory] = useState<Category>("profile");
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await upsert({ category, key, value });
      void logActivity({
        actionType: "ui.memory.save",
        description: `[직접 입력] 기억 저장: ${key.trim()}`,
        status: "success",
      });
      setKey("");
      setValue("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "저장에 실패했습니다.");
    }
  }

  async function handleRemove(id: Id<"memories">, name: string) {
    await remove({ id });
    void logActivity({
      actionType: "ui.memory.delete",
      description: `[직접 입력] 기억 삭제: ${name}`,
      status: "success",
    });
  }

  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.25em] text-jarvis-cyan">MEMORY VAULT</h2>
        <span className="text-xs text-slate-400">🔒 암호화 저장 · {memories?.length ?? 0}개</span>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-[auto_1fr_1fr_auto] gap-2">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as Category)}
          className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-xs outline-none focus:border-jarvis-cyan"
        >
          <option value="profile">프로필</option>
          <option value="preference">선호</option>
          <option value="fact">사실</option>
        </select>
        <input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="키 (예: name)"
          maxLength={100}
          required
          className="min-w-0 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm outline-none focus:border-jarvis-cyan"
        />
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="값 (예: 민수)"
          maxLength={2000}
          required
          className="min-w-0 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm outline-none focus:border-jarvis-cyan"
        />
        <button
          type="submit"
          className="rounded-lg bg-jarvis-emerald/90 px-3 py-1.5 text-sm font-semibold text-black hover:bg-jarvis-emerald"
        >
          저장
        </button>
      </form>
      {error && <p className="text-xs text-red-300">{error}</p>}

      <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
        {memories === undefined && <p className="text-sm text-slate-500">불러오는 중...</p>}
        {memories?.length === 0 && (
          <p className="col-span-full text-sm text-slate-500">
            아직 기억이 없습니다. 같은 키로 저장하면 값이 수정됩니다.
          </p>
        )}
        {memories?.map((m) => (
          <article key={m._id} className="group relative rounded-lg bg-white/[0.03] p-3">
            <span className={`rounded-full px-2 py-0.5 text-[10px] ${CATEGORY_STYLE[m.category]}`}>
              {CATEGORY_LABEL[m.category]}
            </span>
            <p className="mt-2 truncate font-mono text-xs text-slate-400">{m.key}</p>
            <p className="break-words text-sm">{m.value}</p>
            <button
              onClick={() => void handleRemove(m._id, m.key)}
              className="absolute right-2 top-2 text-xs text-slate-500 opacity-0 transition hover:text-red-300 group-hover:opacity-100"
              aria-label="삭제"
            >
              삭제
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

