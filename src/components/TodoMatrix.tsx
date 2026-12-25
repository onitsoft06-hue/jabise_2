"use client";
// To-Do Matrix: Convex와 실시간으로 동기화되는 할 일 체크리스트
import { FormEvent, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export function TodoMatrix() {
  // useQuery: 데이터가 바뀌면 자동으로 다시 렌더링됩니다 (다른 탭 포함).
  const todos = useQuery(api.todos.list);
  const addTodo = useMutation(api.todos.add);
  const setCompleted = useMutation(api.todos.setCompleted);
  const removeTodo = useMutation(api.todos.remove);
  const logActivity = useMutation(api.activities.log);

  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await addTodo({ title, dueDate: dueDate || undefined });
      void logActivity({
        actionType: "ui.todo.add",
        description: `[직접 입력] 할 일 추가: ${title.trim()}`,
        status: "success",
      });
      setTitle("");
      setDueDate("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "추가에 실패했습니다.");
    }
  }

  async function handleToggle(id: Id<"todos">, completed: boolean, name: string) {
    await setCompleted({ id, completed });
    void logActivity({
      actionType: "ui.todo.complete",
      description: `[직접 입력] 할 일 ${completed ? "완료" : "완료 취소"}: ${name}`,
      status: "success",
    });
  }

  async function handleRemove(id: Id<"todos">, name: string) {
    await removeTodo({ id });
    void logActivity({
      actionType: "ui.todo.delete",
      description: `[직접 입력] 할 일 삭제: ${name}`,
      status: "success",
    });
  }

  const remaining = todos?.filter((t) => !t.completed).length ?? 0;

  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.25em] text-jarvis-cyan">TO-DO MATRIX</h2>
        <span className="text-xs text-slate-400">남은 일 {remaining}개</span>
      </div>

      <form onSubmit={handleAdd} className="flex gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="할 일을 입력하세요"
          maxLength={200}
          required
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm outline-none focus:border-jarvis-cyan"
        />
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-slate-300 outline-none focus:border-jarvis-cyan"
        />
        <button
          type="submit"
          className="rounded-lg bg-jarvis-cyan/90 px-3 py-1.5 text-sm font-semibold text-black hover:bg-jarvis-cyan"
        >
          추가
        </button>
      </form>
      {error && <p className="text-xs text-red-300">{error}</p>}

      <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-1">
        {todos === undefined && <li className="text-sm text-slate-500">불러오는 중...</li>}
        {todos?.length === 0 && (
          <li className="text-sm text-slate-500">할 일이 없습니다. “Jarvis, 우유 사기 추가해줘”도 가능해질 예정이에요.</li>
        )}
        {todos?.map((todo) => (
          <li
            key={todo._id}
            className="group flex items-center gap-3 rounded-lg bg-white/[0.03] px-3 py-2"
          >
            <input
              type="checkbox"
              checked={todo.completed}
              onChange={(e) => void handleToggle(todo._id, e.target.checked, todo.title)}
              className="h-4 w-4 accent-emerald-400"
              aria-label={`${todo.title} 완료 여부`}
            />
            <div className="min-w-0 flex-1">
              <p className={`truncate text-sm ${todo.completed ? "text-slate-500 line-through" : ""}`}>
                {todo.title}
              </p>
              {todo.dueDate && <p className="text-[11px] text-slate-500">마감 {todo.dueDate}</p>}
            </div>
            <button
              onClick={() => void handleRemove(todo._id, todo.title)}
              className="text-xs text-slate-500 opacity-0 transition hover:text-red-300 group-hover:opacity-100"
              aria-label="삭제"
            >
              삭제
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

