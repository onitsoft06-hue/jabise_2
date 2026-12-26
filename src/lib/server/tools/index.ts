// 도구 이름 → 실행 함수 연결표(레지스트리)
import { manageTodos } from "./todos";
import { manageMemory } from "./memory";
import { connectIntegration, searchIntegrations } from "./integration";
import { gmailActions } from "./gmail";
import { calendarActions } from "./calendar";
import { notionActions } from "./notion";
import { findAppTools, runAppTool } from "./universal";
import { openTarget } from "./launcher";
import { filesystemMcp } from "./localFiles";
import { callCustomApi, listCustomApis } from "./customApi";
import { bookingNavigator, currencyExchange, weatherForecast, webResearch } from "./convenience";
import type { ToolHandler } from "./types";

// AI가 통합 도구 이름(filesystem_mcp)으로 부르든, 개별 공식 Filesystem MCP 도구 이름(create_directory, write_file 등)으로 부르든 모두 동작하도록 연결합니다.
const withDefaultAction =
  (action: string): ToolHandler =>
  (convex, args) =>
    filesystemMcp(convex, {
      action,
      ...(typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {}),
    });

export const toolHandlers: Record<string, ToolHandler> = {
  manage_todos: manageTodos,
  manage_memory: manageMemory,
  search_integrations: searchIntegrations,
  connect_integration: connectIntegration,
  gmail_actions: gmailActions,
  calendar_actions: calendarActions,
  notion_actions: notionActions,
  find_app_tools: findAppTools,
  run_app_tool: runAppTool,
  list_custom_apis: listCustomApis,
  call_custom_api: callCustomApi,
  weather_forecast: weatherForecast,
  web_research: webResearch,
  currency_exchange: currencyExchange,
  booking_navigator: bookingNavigator,
  open_target: openTarget,
  filesystem_mcp: filesystemMcp,
  local_files: filesystemMcp,
  create_directory: withDefaultAction("create_directory"),
  write_file: withDefaultAction("write_file"),
  edit_file: withDefaultAction("edit_file"),
  read_file: withDefaultAction("read_file"),
  read_multiple_files: withDefaultAction("read_multiple_files"),
  list_directory: withDefaultAction("list_directory"),
  directory_tree: withDefaultAction("directory_tree"),
  move_file: withDefaultAction("move_file"),
  search_files: withDefaultAction("search_files"),
  get_file_info: withDefaultAction("get_file_info"),
  list_allowed_directories: withDefaultAction("list_allowed_directories"),
};
