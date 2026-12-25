// manage_todos 도구 실행 로직 (Convex todos 테이블을 사용)
import { z } from "zod";
import { api } from "../../../../convex/_generated/api";
import { ToolInputError, type ToolHandler, type ToolResult } from "./types";

// 모델이 null을 보내는 경우도 있어서 optional 대신 nullish를 사용합니다.
const titleField = z.string().trim().min(1).max(200);

const argsSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("add"),
    title: titleField,
    due_date: z.string().trim().max(50).nullish(),
  }),
  z.object({
    operation: z.literal("list"),
    status: z.enum(["pending", "completed", "all"]).nullish(),
  }),
  z.object({
    operation: z.literal("complete"),
    title: titleField.nullish(),
    todo_id: z.string().trim().max(100).nullish(),
  }),
  z.object({
    operation: z.literal("delete"),
    title: titleField.nullish(),
    todo_id: z.string().trim().max(100).nullish(),
  }),
]);

export const manageTodos: ToolHandler = async (convex, rawArgs) => {
  const parsed = argsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new ToolInputError("인자가 올바르지 않습니다. operation(add/list/complete/delete)과 필요한 title을 확인하세요.");
  }
  const args = parsed.data;

  // 내 할 일 전체 (최신순). 서버가 로그인 사용자를 확인하므로 내 것만 옵니다.
  const todos = await convex.query(api.todos.list, {});

  switch (args.operation) {
    case "add": {
      await convex.mutation(api.todos.add, {
        title: args.title,
        dueDate: args.due_date || undefined,
      });
      return {
        ok: true,
        summary: `할 일 추가: ${args.title}${args.due_date ? ` (마감 ${args.due_date})` : ""}`,
        data: { ok: true, added: args.title, due_date: args.due_date ?? null },
      };
    }

    case "list": {
      const status = args.status ?? "pending";
      const filtered = todos.filter((t) =>
        status === "all" ? true : status === "pending" ? !t.completed : t.completed,
      );
      return {
        ok: true,
        summary: `할 일 조회 (${status}): ${filtered.length}개`,
        data: {
          ok: true,
          count: filtered.length,
          todos: filtered.map((t) => ({
            todo_id: t._id,
            title: t.title,
            due_date: t.dueDate ?? null,
            completed: t.completed,
          })),
        },
      };
    }

    case "complete":
    case "delete": {
      const target = findTarget(todos, args.title ?? null, args.todo_id ?? null, args.operation);
      if ("result" in target) return target.result; // 후보가 없거나 여러 개인 경우

      if (args.operation === "complete") {
        await convex.mutation(api.todos.setCompleted, { id: target.todo._id, completed: true });
        return {
          ok: true,
          summary: `할 일 완료: ${target.todo.title}`,
          data: { ok: true, completed: target.todo.title },
        };
      }
      await convex.mutation(api.todos.remove, { id: target.todo._id });
      return {
        ok: true,
        summary: `할 일 삭제: ${target.todo.title}`,
        data: { ok: true, deleted: target.todo.title },
      };
    }
  }
};

type Todo = { _id: import("../../../../convex/_generated/dataModel").Id<"todos">; title: string; completed: boolean };

// 완료/삭제할 할 일을 id 또는 제목으로 찾습니다. (애매하면 후보를 돌려주고 사용자에게 되묻게 함)
function findTarget(
  todos: Todo[],
  title: string | null,
  todoId: string | null,
  operation: "complete" | "delete",
): { todo: Todo } | { result: ToolResult } {
  if (todoId) {
    const byId = todos.find((t) => t._id === todoId);
    if (byId) return { todo: byId };
  }
  if (!title) {
    throw new ToolInputError("title 또는 todo_id가 필요합니다.");
  }

  const needle = title.toLowerCase();
  // 완료 처리는 "아직 안 끝난 일"에서 우선 찾습니다.
  const pool = operation === "complete" ? todos.filter((t) => !t.completed) : todos;
  const exact = pool.filter((t) => t.title.toLowerCase() === needle);
  const matches = exact.length > 0 ? exact : pool.filter((t) => t.title.toLowerCase().includes(needle));

  if (matches.length === 1) return { todo: matches[0] };
  if (matches.length === 0) {
    return {
      result: {
        ok: false,
        summary: `할 일을 찾지 못함: ${title}`,
        data: { ok: false, error: "일치하는 할 일이 없습니다.", searched: title },
      },
    };
  }
  return {
    result: {
      ok: false,
      summary: `할 일 후보가 여러 개: ${title}`,
      data: {
        ok: false,
        error: "일치하는 할 일이 여러 개입니다. 사용자에게 어느 것인지 물어보세요.",
        candidates: matches.slice(0, 5).map((t) => ({ todo_id: t._id, title: t.title })),
      },
    },
  };
}

