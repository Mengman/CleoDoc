import { getSoftwareConfig, saveOpenAiCompatibleSoftwareConfig } from "@cleodoc/config";
import { AppError } from "@cleodoc/contracts";
import type { DesktopCredentialStore } from "./desktop-credential-store.js";
import type {
  DesktopLlmApiSettings,
  SaveDesktopLlmApiSettingsInput,
} from "../shared/desktop-api.js";

export class DesktopLlmSettingsService {
  constructor(private readonly credentials: DesktopCredentialStore) {}

  async get(): Promise<DesktopLlmApiSettings> {
    // Return explicit model selection and catalog without exposing the stored secret.
    // 1. Require the supported explicitly selected provider.
    // 2. Read only credential availability and masked-length metadata.
    // 3. Project the current endpoint, selected model and configured catalog.
    const config = getSoftwareConfig();
    const provider = config.llm.providers["openai-compatible"];
    if (
      config.llm.selectedProvider !== "openai-compatible" ||
      config.llm.selectedModel === null ||
      provider === undefined
    )
      throw new AppError(
        "CONFIG_ERROR",
        "当前桌面设置仅支持已明确选择的 OpenAI-compatible 供应商。",
      );
    const available = await this.credentials.isAvailable();
    const configured = await this.credentials.hasApiKey(config.llm.selectedProvider);
    const key =
      available && configured
        ? await this.credentials.readApiKey(config.llm.selectedProvider)
        : undefined;
    return {
      baseUrl: provider.baseUrl,
      modelName: config.llm.selectedModel,
      models: Object.entries(provider.models).map(([id, model]) => ({
        id,
        displayName: model.displayName,
      })),
      apiKeyConfigured: configured,
      apiKeyLength: key?.length ?? null,
      secureStorageAvailable: available,
    };
  }

  async save(input: SaveDesktopLlmApiSettingsInput): Promise<DesktopLlmApiSettings> {
    // Save supported explicit connection settings and publish the next native-run configuration.
    const provider = getSoftwareConfig().llm.providers["openai-compatible"];
    if (provider?.models[input.modelName] === undefined)
      throw new AppError("CONFIG_ERROR", "所选模型不在已配置的模型清单中。");
    const url = new URL(input.baseUrl);
    if (!["https:", "http:"].includes(url.protocol) || url.username !== "" || url.password !== "")
      throw new AppError(
        "VALIDATION_ERROR",
        "模型接口地址必须使用 HTTP/HTTPS，且不能包含登录凭据。",
      );
    if (input.apiKey !== undefined)
      await this.credentials.saveApiKey("openai-compatible", input.apiKey);
    await saveOpenAiCompatibleSoftwareConfig(input.baseUrl, input.modelName);
    return this.get();
  }
}
