import { AppError, type MaterialSourceLanguage } from "../../contracts/src/index.js";
import type { ChunkTokenizer } from "@cleodoc/document-ingestion";

import type { DisposableChunkTokenizer, MaterialTokenizerModel } from "./material-types.js";

export class MaterialTokenizerPool {
  private readonly opened = new Map<MaterialSourceLanguage, Promise<DisposableChunkTokenizer>>();

  constructor(
    private readonly models: Readonly<Record<MaterialSourceLanguage, MaterialTokenizerModel>>,
  ) {}

  get(language: MaterialSourceLanguage): Promise<ChunkTokenizer> {
    const existing = this.opened.get(language);
    if (existing !== undefined) return existing;
    const opened = this.open(language);
    this.opened.set(language, opened);
    return opened;
  }

  model(language: MaterialSourceLanguage): MaterialTokenizerModel {
    return this.models[language];
  }

  async close(): Promise<void> {
    const tokenizers = await Promise.allSettled(this.opened.values());
    this.opened.clear();
    await Promise.all(
      tokenizers.flatMap((result) =>
        result.status === "fulfilled" ? [result.value.dispose()] : [],
      ),
    );
  }

  private async open(language: MaterialSourceLanguage): Promise<DisposableChunkTokenizer> {
    const model = this.models[language];
    const tokenizer = await model.openTokenizer();
    if (
      tokenizer.modelId !== model.modelId ||
      tokenizer.modelRevision !== model.modelRevision ||
      tokenizer.maxInputTokens !== model.maxInputTokens
    ) {
      await tokenizer.dispose();
      throw new AppError("CONFIG_ERROR", `资料 ${language} Tokenizer 与模型配置不一致。`);
    }
    return tokenizer;
  }
}
