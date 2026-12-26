import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseDocument } from "yaml";
import { z } from "zod";

import { AppError } from "@cleodoc/contracts";
import { resolveCleoDocHome } from "./config-paths.js";
import { writeYamlAtomic } from "./yaml-file.js";
import {
  providerApiSchema,
  softwareConfigSchema,
  type SoftwareConfig,
  type SoftwareConfigLoadResult,
  type SoftwareConfigWarning,
} from "./software-config-schema.js";

const positiveInteger = z.number().int().positive();
const positiveRatio = z.number().positive().max(1);
const USER_FIELD_SCHEMAS = new Map<string, z.ZodType>([
  ["gpuAcceleration", z.boolean()],
  ["schemaVersion", z.literal(1)],
  ["llm.selectedProvider", z.string().min(1).nullable()],
  ["llm.selectedModel", z.string().min(1).nullable()],
  ["llm.modelParameters.reasoningEnabled", z.boolean()],
  ["llm.modelParameters.reasoningEffort", z.enum(["low", "medium", "high"])],
  ["llm.timeouts.connectionMs", positiveInteger],
  ["llm.timeouts.overallMs", positiveInteger],
  ["agent.maxToolRounds", positiveInteger],
  ["agent.systemInstructionFile", z.string().trim().min(1).nullable()],
  ["agent.compaction.enabled", z.boolean()],
  ["agent.compaction.reserveTokens", positiveInteger],
  ["agent.compaction.keepRecentTokens", z.number().int().nonnegative()],
  ["web.enabled", z.boolean()],
  ["web.fetchTimeoutMs", positiveInteger.max(120_000)],
  ["web.maxInlineChars", positiveInteger.max(100_000)],
  ["rag.chunking.splitSearchWindowRatio", positiveRatio],
  ["rag.retrieval.candidateLimit", positiveInteger.max(100)],
  ["rag.retrieval.rrfK", positiveInteger],
  ["rag.retrieval.contextMaxCharacters", positiveInteger],
  ["rag.retrieval.maxSourceRatio", positiveRatio],
  ["rag.languageDetection.minBlockUnits", positiveInteger],
  ["rag.embedding.worker.chunkBatchSize", positiveInteger],
  ["materials.maxImportBytes", positiveInteger],
  ["database.busyTimeoutMs", positiveInteger],
]);

export interface SoftwareConfigServiceOptions {
  environment?: NodeJS.ProcessEnv;
  defaultConfigPath?: string;
}

export class SoftwareConfigService {
  readonly homeDirectory: string;
  readonly userConfigPath: string;
  private resolvedDefaultConfigPath: string | null = null;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly explicitDefaultConfigPath?: string;

  constructor(options: SoftwareConfigServiceOptions = {}) {
    this.environment = options.environment ?? process.env;
    this.homeDirectory = resolveCleoDocHome(this.environment);
    this.userConfigPath = path.join(this.homeDirectory, "config.yaml");
    this.explicitDefaultConfigPath = options.defaultConfigPath;
  }

  async load(): Promise<SoftwareConfigLoadResult> {
    // Load software defaults and explicit user overrides.
    // 1. Read and validate the bundled configuration.
    // 2. Parse user YAML without silently losing the instruction selection.
    // 3. Merge validated fields and report optional-field warnings.
    const defaultConfigPath = await this.resolveDefaultConfigPath();
    this.resolvedDefaultConfigPath = defaultConfigPath;
    const defaults = await this.readDefaults(defaultConfigPath);
    const userContent = await readFile(this.userConfigPath, "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    if (userContent === null) {
      await writeYamlAtomic(this.userConfigPath, { schemaVersion: 1 });
      return { config: defaults, warnings: [] };
    }

    const warnings: SoftwareConfigWarning[] = [];
    const userDocument = parseDocument(userContent, { uniqueKeys: true });
    if (userDocument.errors.length > 0) {
      throw new AppError("CONFIG_ERROR", "用户配置 YAML 无效，无法确定系统指令选择。");
    }
    const raw = userDocument.toJS({ maxAliasCount: 0 });
    if (!isRecord(raw)) {
      return {
        config: defaults,
        warnings: [{ path: "config.yaml", message: "用户配置必须是对象，已使用软件默认配置。" }],
      };
    }

    const merged = structuredClone(defaults);
    applyUserValues(raw, merged as unknown as Record<string, unknown>, warnings);
    warnUnavailableSelection(merged, warnings);
    const parsed = softwareConfigSchema.safeParse(merged);
    if (!parsed.success) {
      throw new AppError("CONFIG_ERROR", "合并后的软件配置无效。", {
        details: { issues: formatIssues(parsed.error.issues) },
      });
    }
    return { config: parsed.data, warnings };
  }

  async saveOpenAiCompatibleSelection(baseUrl: string, modelName: string): Promise<void> {
    // Preserve existing user overrides while updating the temporary desktop LLM connection.
    // 1. Read and validate the current user YAML before making any changes.
    // 2. Merge only the provider, model, and OpenAI-compatible endpoint fields.
    // 3. Atomically replace the user YAML so interrupted writes cannot corrupt it.
    const userConfig = await this.readUserConfigForUpdate();
    const llm = isRecord(userConfig.llm) ? userConfig.llm : {};
    const providers = isRecord(llm.providers) ? llm.providers : {};
    const openAiCompatible = isRecord(providers["openai-compatible"])
      ? providers["openai-compatible"]
      : {};
    await writeYamlAtomic(this.userConfigPath, {
      ...userConfig,
      schemaVersion: 1,
      llm: {
        ...llm,
        selectedProvider: "openai-compatible",
        selectedModel: modelName,
        providers: {
          ...providers,
          "openai-compatible": { ...openAiCompatible, baseUrl },
        },
      },
    });
  }

  async saveSystemInstructionFile(file: string | null): Promise<void> {
    // Save the selected file separately from the immutable bundled system instruction.
    const selected = z.string().trim().min(1).nullable().safeParse(file);
    if (!selected.success) throw new AppError("CONFIG_ERROR", "系统指令文件设置无效。");
    const config = await this.readUserConfigForUpdate();
    const agent = isRecord(config.agent) ? config.agent : {};
    await writeYamlAtomic(this.userConfigPath, {
      ...config,
      schemaVersion: 1,
      agent: { ...agent, systemInstructionFile: selected.data },
    });
  }

  async saveModelSelection(providerId: string, modelId: string): Promise<void> {
    // Preserve other user overrides while saving the current model selection.
    const userConfig = await this.readUserConfigForUpdate();
    const llm = isRecord(userConfig.llm) ? userConfig.llm : {};
    await writeYamlAtomic(this.userConfigPath, {
      ...userConfig,
      schemaVersion: 1,
      llm: { ...llm, selectedProvider: providerId, selectedModel: modelId },
    });
  }

  async saveModelParameters(input: {
    reasoningEnabled: boolean;
    reasoningEffort?: "low" | "medium" | "high";
  }): Promise<void> {
    // Preserve other user overrides while saving global model parameters.
    const userConfig = await this.readUserConfigForUpdate();
    const llm = isRecord(userConfig.llm) ? userConfig.llm : {};
    await writeYamlAtomic(this.userConfigPath, {
      ...userConfig,
      schemaVersion: 1,
      llm: { ...llm, modelParameters: input },
    });
  }

  get defaultConfigPath(): string {
    if (this.resolvedDefaultConfigPath === null) {
      throw new AppError("CONFIG_ERROR", "软件默认配置尚未加载。");
    }
    return this.resolvedDefaultConfigPath;
  }

  private async readDefaults(defaultConfigPath: string): Promise<SoftwareConfig> {
    // Read and validate the bundled software defaults.
    const content = await readFile(defaultConfigPath, "utf8").catch((error: unknown) => {
      throw new AppError("CONFIG_ERROR", "找不到随软件发行的默认配置。", {
        cause: error,
        details: { defaultConfigPath },
      });
    });
    const document = parseDocument(content, { uniqueKeys: true });
    if (document.errors.length > 0) {
      throw new AppError("CONFIG_ERROR", "软件默认配置 YAML 无效。", {
        details: { message: document.errors[0]!.message, defaultConfigPath },
      });
    }
    const parsed = softwareConfigSchema.safeParse(document.toJS({ maxAliasCount: 0 }));
    if (!parsed.success) {
      throw new AppError("CONFIG_ERROR", "软件默认配置未通过 Schema 校验。", {
        details: { issues: formatIssues(parsed.error.issues), defaultConfigPath },
      });
    }
    return parsed.data;
  }

  private async readUserConfigForUpdate(): Promise<Record<string, unknown>> {
    // Read a writable user configuration without silently replacing malformed content.
    const content = await readFile(this.userConfigPath, "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "schemaVersion: 1\n";
        throw error;
      },
    );
    const document = parseDocument(content, { uniqueKeys: true });
    if (document.errors.length > 0) {
      throw new AppError("CONFIG_ERROR", "用户配置 YAML 无效，无法保存模型配置。");
    }
    const raw = document.toJS({ maxAliasCount: 0 });
    if (!isRecord(raw)) {
      throw new AppError("CONFIG_ERROR", "用户配置必须是对象，无法保存模型配置。");
    }
    return raw;
  }

  private async resolveDefaultConfigPath(): Promise<string> {
    // Resolve the explicit or bundled default configuration file.
    const environmentPath = this.environment.CLEODOC_DEFAULT_CONFIG;
    if (this.explicitDefaultConfigPath !== undefined)
      return path.resolve(this.explicitDefaultConfigPath);
    if (environmentPath !== undefined && environmentPath.trim() !== "")
      return path.resolve(environmentPath);

    const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.resolve(moduleDirectory, "../../../resources/config/software-default.yaml"),
      path.resolve(moduleDirectory, "../../../../resources/config/software-default.yaml"),
    ];
    for (const candidate of candidates) {
      if (
        await access(candidate).then(
          () => true,
          () => false,
        )
      )
        return candidate;
    }
    return candidates[0]!;
  }
}

function applyUserValues(
  raw: Record<string, unknown>,
  target: Record<string, unknown>,
  warnings: SoftwareConfigWarning[],
  prefix = "",
): void {
  // Apply explicit user fields without silently replacing model routing or instruction choices.
  // 1. Validate known leaves and reject malformed LLM or system-instruction selections.
  // 2. Recursively merge valid configuration containers.
  // 3. Warn about optional invalid or unknown fields without changing model routing.
  for (const [key, value] of Object.entries(raw)) {
    const fieldPath = prefix === "" ? key : `${prefix}.${key}`;
    const schema = resolveUserFieldSchema(fieldPath, target);
    if (schema !== undefined) {
      const parsed = schema.safeParse(value);
      if (parsed.success) setPath(target, fieldPath, parsed.data);
      else if (fieldPath === "agent.systemInstructionFile")
        throw new AppError("CONFIG_ERROR", "系统指令文件设置无效，不能恢复为默认指令。");
      else if (fieldPath.startsWith("llm."))
        throw new AppError("CONFIG_ERROR", "模型配置值无效，不能替换为默认模型或服务地址。");
      else warnings.push({ path: fieldPath, message: "配置值无效，已使用软件默认值。" });
      continue;
    }
    if (hasKnownChild(fieldPath, target) && isRecord(value)) {
      applyUserValues(value, target, warnings, fieldPath);
      continue;
    }
    if (hasKnownChild(fieldPath, target) && (fieldPath === "llm" || fieldPath.startsWith("llm.")))
      throw new AppError("CONFIG_ERROR", "模型配置结构无效，请修正后重试。");
    warnings.push({ path: fieldPath, message: "未知或不可覆盖的配置项，已忽略。" });
  }
}

function warnUnavailableSelection(config: SoftwareConfig, warnings: SoftwareConfigWarning[]): void {
  // Report unavailable explicit model choices without replacing them.
  // 1. Warn when the selected provider is absent from the current catalog.
  // 2. Warn when its selected model is unavailable.
  // 3. Preserve the user's identity so native execution fails explicitly.
  if (
    config.llm.selectedProvider !== null &&
    config.llm.providers[config.llm.selectedProvider] === undefined
  ) {
    warnings.push({
      path: "llm.selectedProvider",
      message: "所选 Provider 不存在；请重新选择，运行时不会替换为默认模型。",
    });
  }
  const selectedProvider = config.llm.selectedProvider;
  if (
    selectedProvider !== null &&
    config.llm.selectedModel !== null &&
    config.llm.providers[selectedProvider]?.models[config.llm.selectedModel] === undefined
  ) {
    warnings.push({
      path: "llm.selectedModel",
      message: "模型不在当前 Provider 中；请重新选择，运行时不会替换为默认模型。",
    });
  }
}

function resolveUserFieldSchema(
  fieldPath: string,
  target: Record<string, unknown>,
): z.ZodType | undefined {
  // Resolve fixed leaf schemas and dynamic provider endpoint/protocol overrides.
  const direct = USER_FIELD_SCHEMAS.get(fieldPath);
  if (direct !== undefined) return direct;
  const providerMatch = /^llm\.providers\.([^.]+)\.(baseUrl|api)$/u.exec(fieldPath);
  if (providerMatch === null) return undefined;
  const providerId = providerMatch[1]!;
  const llm = isRecord(target.llm) ? target.llm : undefined;
  const providers = llm !== undefined && isRecord(llm.providers) ? llm.providers : undefined;
  if (providers === undefined || !isRecord(providers[providerId])) return undefined;
  return providerMatch[2] === "baseUrl" ? z.url() : providerApiSchema;
}

function hasKnownChild(pathPrefix: string, target: Record<string, unknown>): boolean {
  if (pathPrefix === "llm.providers") return true;
  if (/^llm\.providers\.[^.]+$/u.test(pathPrefix)) {
    const providerId = pathPrefix.slice("llm.providers.".length);
    const llm = isRecord(target.llm) ? target.llm : undefined;
    const providers = llm !== undefined && isRecord(llm.providers) ? llm.providers : undefined;
    return providers !== undefined && isRecord(providers[providerId]);
  }
  const prefix = `${pathPrefix}.`;
  return [...USER_FIELD_SCHEMAS.keys()].some((pathValue) => pathValue.startsWith(prefix));
}

function setPath(target: Record<string, unknown>, fieldPath: string, value: unknown): void {
  const segments = fieldPath.split(".");
  let current = target;
  for (const segment of segments.slice(0, -1))
    current = current[segment] as Record<string, unknown>;
  current[segments.at(-1)!] = value;
}

function formatIssues(
  issues: readonly z.core.$ZodIssue[],
): Array<{ path: string; message: string }> {
  return issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
