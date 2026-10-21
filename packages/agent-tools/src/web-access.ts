import path from "node:path";
import type {
  ExtensionFactory,
  ToolDefinition,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import type { SoftwareConfig } from "../../config/src/index.js";
import { AppError } from "../../contracts/src/index.js";
import { writeJsonAtomic } from "../../filesystem/src/index.js";
import { guardTool, type ProjectToolContext } from "./guard-tool.js";
import type { ApplicationApprovals } from "./tool-authorization.js";

export const WEB_ACCESS_TOOL_NAMES = ["web_search", "fetch_content", "get_search_content"] as const;

export async function initializeWebAccess(
  directory: string,
  config: SoftwareConfig["web"],
): Promise<ExtensionFactory | undefined> {
  // Prepare the application's derived plugin policy before its first native module import.
  // 1. Keep plugin discovery and caches inside CleoDoc's software directory.
  // 2. Select keyless Exa search and HTTP-only extraction with explicit feature limits.
  // 3. Import the pinned upstream extension without copying its implementation.
  if (!config.enabled) return undefined;
  process.env.PI_CODING_AGENT_DIR = directory;
  // This process uses keyless MCP, never an unrelated inherited Exa account.
  delete process.env.EXA_API_KEY;
  await writeJsonAtomic(path.join(directory, "web-search.json"), {
    provider: "exa",
    webSearch: { allowedProviders: ["exa"] },
    workflow: "none",
    autoOpenBrowser: false,
    toolActivation: "eager",
    toolExposure: "direct",
    maxInlineContentChars: config.maxInlineChars,
    fetch: {
      defaultMode: "readable",
      allowedModes: ["readable"],
      timeout: config.fetchTimeoutMs / 1000,
    },
    fetchRouting: { providers: ["http"], allowRemoteHostedProviders: false },
    tools: {
      webSearch: { enabled: true },
      fetchContent: { enabled: true },
      getSearchContent: { enabled: true },
      sourceCheck: { enabled: false },
    },
    commands: {
      websearch: { enabled: false },
      curator: { enabled: false },
      search: { enabled: false },
      "google-account": { enabled: false },
    },
    githubClone: { enabled: false },
    githubPrIssue: { enabled: false },
    image: { enabled: false },
    pdf: { enabled: false },
  });
  try {
    return (await import("pi-web-access/dist/index.js")).default;
  } catch (error) {
    throw new AppError("CONFIG_ERROR", "无法加载网页访问插件。", { cause: error });
  }
}

export function createWebAccessExtension(
  webAccessPlugin: ExtensionFactory,
  runtime: ProjectToolContext,
  approvals: ApplicationApprovals,
): ExtensionFactory {
  // Apply project policy to the web access plugin while retaining native session hooks.
  // 1. Select only the three public reading tools and accurate model-facing schemas.
  // 2. Apply the existing project task, cancellation and authorization boundary.
  // 3. Preserve upstream lifecycle hooks while omitting optional commands and shortcuts.
  return (pi) =>
    webAccessPlugin(
      new Proxy(pi, {
        get(target, key, receiver) {
          // Route only selected tool registration through the project execution boundary.
          // 1. Filter registrations by the fixed tool set.
          // 2. Apply schemas and guarded execution to the original definitions.
          // 3. Retain the extension API for native lifecycle and result persistence.
          if (key === "registerTool")
            return (tool: ToolDefinition): void => {
              // Register the upstream implementation with CleoDoc's public-reading policy.
              // 1. Keep only a selected tool and describe its supported inputs.
              // 2. Validate URL features or native session ownership before execution.
              // 3. Delegate transport, extraction and cache behavior to the original tool.
              if (!WEB_ACCESS_TOOL_NAMES.some((name) => name === tool.name)) return;
              pi.registerTool(
                guardTool(
                  {
                    ...tool,
                    ...(tool.name === "web_search"
                      ? {
                          description:
                            "Search public web sources with the configured Exa service and return cited results.",
                          promptSnippet:
                            "Search using query or queries, then read a selected URL with fetch_content.",
                        }
                      : tool.name === "fetch_content"
                        ? {
                            description:
                              "Read public HTTP/HTTPS webpage text and return readable content with a responseId for continuation.",
                            promptSnippet:
                              "Read a URL with url or urls; use get_search_content with its responseId to retrieve more text.",
                          }
                        : {}),
                    parameters: webParameters(tool),
                    requiresAuthorization: false,
                    async execute(id, args, signal, update, context) {
                      // Validate public inputs and keep plugin failure details outside model and UI output.
                      if (tool.name === "fetch_content")
                        validatePageArguments(args as Record<string, unknown>);
                      if (tool.name === "get_search_content")
                        validateStoredReference(args as Record<string, unknown>, context);
                      const result = await tool.execute(id, args, signal, update, context);
                      if (result.isError) {
                        signal?.throwIfAborted();
                        const text = result.content
                          .filter((item) => item.type === "text")
                          .map((item) => item.text)
                          .join("\n");
                        throw publicWebFailure(text);
                      }
                      return result;
                    },
                  },
                  runtime,
                  approvals,
                ),
              );
            };
          if (key === "registerCommand" || key === "registerShortcut") return (): void => undefined;
          return Reflect.get(target, key, receiver);
        },
      }),
    );
}

function publicWebFailure(text: string): AppError {
  // Preserve actionable failure categories without exposing upstream paths or unsupported setup advice.
  const message = /too large|size limit|exceeds.*limit/iu.test(text)
    ? "网页响应过大，无法读取，请选择其他页面。"
    : /timeout|timed out|aborted/iu.test(text)
      ? "Web 请求超时，请稍后重试。"
      : "Web 工具执行失败，请检查网络和目标地址，或重新搜索、读取网页。";
  return new AppError("TOOL_EXECUTION_FAILED", message);
}

function webParameters(tool: ToolDefinition): TSchema {
  // Expose only public reading inputs; service selection and privileged features are host policy.
  // 1. Preserve the upstream stored-content paging contract.
  // 2. Limit page reading to public URL inputs.
  // 3. Bound search inputs while keeping backend selection in software policy.
  if (tool.name === "get_search_content") return tool.parameters;
  if (tool.name === "fetch_content")
    return Type.Object(
      {
        url: Type.Optional(Type.String({ maxLength: 8192 })),
        urls: Type.Optional(
          Type.Array(Type.String({ maxLength: 8192 }), { minItems: 1, maxItems: 10 }),
        ),
      },
      { additionalProperties: false },
    );
  return Type.Object(
    {
      query: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
      queries: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 4000 }), { minItems: 1, maxItems: 10 }),
      ),
      numResults: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
      recencyFilter: Type.Optional(
        Type.Union([
          Type.Literal("day"),
          Type.Literal("week"),
          Type.Literal("month"),
          Type.Literal("year"),
        ]),
      ),
      domainFilter: Type.Optional(Type.Array(Type.String({ maxLength: 253 }), { maxItems: 20 })),
    },
    { additionalProperties: false },
  );
}

function validatePageArguments(args: Record<string, unknown>): void {
  // Accept public page URLs without enabling filesystem, media or credentialed fetch paths.
  const urls = Array.isArray(args.urls) ? args.urls : [args.url];
  if (urls.length === 0) throw new AppError("VALIDATION_ERROR", "请提供网页地址。");
  for (const value of urls) {
    let url: URL;
    try {
      url = new URL(String(value));
    } catch {
      throw new AppError("VALIDATION_ERROR", "网页地址无效。");
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new AppError("VALIDATION_ERROR", "仅支持不含登录凭据的 HTTP/HTTPS 网页。");
    if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(url.hostname))
      throw new AppError("VALIDATION_ERROR", "当前仅支持网页正文，不支持视频解析。");
  }
}

function validateStoredReference(args: Record<string, unknown>, context: ExtensionContext): void {
  // Use the native branch as the ownership record rather than maintaining another result registry.
  const owned = context.sessionManager
    .getBranch()
    .some(
      (entry) =>
        entry.type === "custom" &&
        entry.customType === "web-search-results" &&
        typeof entry.data === "object" &&
        entry.data !== null &&
        "id" in entry.data &&
        entry.data.id === args.responseId,
    );
  if (!owned)
    throw new AppError(
      "TOOL_EXECUTION_FAILED",
      "当前 Session 没有这条网页结果，请重新搜索或读取。",
    );
}
