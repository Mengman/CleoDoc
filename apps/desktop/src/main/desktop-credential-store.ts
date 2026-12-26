import { access, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

import { AppError } from "@cleodoc/contracts";

export interface DesktopSecretProtection {
  readonly isAvailable: () => Promise<boolean>;
  readonly encrypt: (plainText: string) => Promise<Buffer>;
  readonly decrypt: (
    encrypted: Buffer,
  ) => Promise<{ readonly result: string; readonly shouldReEncrypt: boolean }>;
}

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

export class DesktopCredentialStore {
  constructor(
    private readonly credentialsDirectory: string,
    private readonly protection: DesktopSecretProtection,
  ) {}

  async isAvailable(): Promise<boolean> {
    return this.protection.isAvailable();
  }

  async isPersistenceAvailable(): Promise<boolean> {
    return this.isAvailable();
  }

  async hasApiKey(providerId = "openai-compatible"): Promise<boolean> {
    const target = this.resolveCredentialPath(providerId);
    return access(target).then(
      () => true,
      () => false,
    );
  }

  async saveApiKey(providerId: string, apiKey: string): Promise<void> {
    const target = this.resolveCredentialPath(providerId);
    const encrypted = await this.encryptApiKey(apiKey);
    await writeBufferAtomic(target, encrypted);
  }

  async readApiKey(providerId = "openai-compatible"): Promise<string | undefined> {
    // Decrypt the requested provider key and refresh ciphertext after OS key rotation.
    const target = this.resolveCredentialPath(providerId);
    const encrypted = await readFile(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw new AppError("IO_ERROR", "无法读取已保存的 API Key。", { cause: error });
    });
    if (encrypted === undefined) return undefined;
    try {
      const decrypted = await this.protection.decrypt(encrypted);
      if (decrypted.shouldReEncrypt) {
        await this.saveApiKey(providerId, decrypted.result);
      }
      return decrypted.result;
    } catch (error) {
      throw new AppError("CONFIG_ERROR", "无法解密已保存的 API Key。", { cause: error });
    }
  }

  async deleteApiKey(providerId: string): Promise<void> {
    const target = this.resolveCredentialPath(providerId);
    await rm(target, { force: true });
  }

  private resolveCredentialPath(providerId: string): string {
    if (!PROVIDER_ID_PATTERN.test(providerId)) {
      throw new AppError("CONFIG_ERROR", "供应商凭据标识无效。");
    }
    return path.join(this.credentialsDirectory, `${providerId}.bin`);
  }

  private async encryptApiKey(apiKey: string): Promise<Buffer> {
    // Refuse persistence when the operating system cannot protect the credential.
    if (!(await this.protection.isAvailable())) {
      throw new AppError("CONFIG_ERROR", "当前系统没有可用的安全凭据存储，API Key 未保存。");
    }
    try {
      return await this.protection.encrypt(apiKey);
    } catch (error) {
      throw new AppError("CONFIG_ERROR", "系统安全凭据存储暂时不可用，API Key 未保存。", {
        cause: error,
      });
    }
  }
}

async function writeBufferAtomic(filePath: string, value: Buffer): Promise<void> {
  // Write encrypted bytes through a restricted temporary file and atomic replacement.
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  let handle;
  try {
    handle = await open(temporaryPath, "wx", 0o600);
    await handle.writeFile(value);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporaryPath, filePath);
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}
