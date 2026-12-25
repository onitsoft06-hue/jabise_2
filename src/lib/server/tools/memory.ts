// manage_memory 도구 실행 로직 (Convex memories 테이블을 사용)
// 값(value)은 Convex 함수 안에서 암호화되어 저장됩니다.
import { z } from "zod";
import { api } from "../../../../convex/_generated/api";
import { ToolInputError, type ToolHandler } from "./types";

const keyField = z.string().trim().min(1).max(100);
const valueField = z.string().trim().min(1).max(2000);
const categoryField = z.enum(["preference", "profile", "fact"]);

const argsSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("save"),
    category: categoryField.nullish(),
    key: keyField,
    value: valueField,
  }),
  z.object({
    operation: z.literal("update"),
    category: categoryField.nullish(),
    key: keyField,
    value: valueField,
  }),
  z.object({ operation: z.literal("delete"), key: keyField }),
  z.object({ operation: z.literal("get_all") }),
]);

export const manageMemory: ToolHandler = async (convex, rawArgs) => {
  const parsed = argsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    throw new ToolInputError("인자가 올바르지 않습니다. operation(save/update/delete/get_all)과 key, value를 확인하세요.");
  }
  const args = parsed.data;

  switch (args.operation) {
    case "save":
    case "update": {
      const existing = await convex.query(api.memories.list, {});
      const found = existing.find((m) => m.key === args.key);

      // update는 "이미 있는 기억"을 고치는 것이므로, 없으면 save를 쓰도록 안내합니다.
      if (args.operation === "update" && !found) {
        return {
          ok: false,
          summary: `기억 수정 실패(없음): ${args.key}`,
          data: { ok: false, error: "해당 key의 기억이 없습니다. 새로 저장하려면 save를 사용하세요.", key: args.key },
        };
      }
      const category = args.category ?? found?.category ?? "fact";
      const result = await convex.mutation(api.memories.upsert, {
        category,
        key: args.key,
        value: args.value,
      });
      // ※ 활동 로그(summary)에는 값이 아니라 key만 남깁니다. (값은 암호화 저장되므로 로그에도 노출 X)
      return {
        ok: true,
        summary: `기억 ${result.created ? "저장" : "수정"}: ${args.key}`,
        data: { ok: true, key: args.key, category, action: result.created ? "created" : "updated" },
      };
    }

    case "delete": {
      const result = await convex.mutation(api.memories.removeByKey, { key: args.key });
      return {
        ok: result.deleted,
        summary: result.deleted ? `기억 삭제: ${args.key}` : `기억 삭제 실패(없음): ${args.key}`,
        data: result.deleted
          ? { ok: true, deleted: args.key }
          : { ok: false, error: "해당 key의 기억이 없습니다.", key: args.key },
      };
    }

    case "get_all": {
      const memories = await convex.query(api.memories.list, {});
      return {
        ok: true,
        summary: `기억 전체 조회: ${memories.length}개`,
        data: {
          ok: true,
          count: memories.length,
          memories: memories.map((m) => ({ category: m.category, key: m.key, value: m.value })),
        },
      };
    }
  }
};

