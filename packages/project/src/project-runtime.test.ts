import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TEST_PROJECT_OPTIONS } from "../../../test/runtime-options.js";

import { afterEach, expect, it } from "vitest";

import type { ProjectDatabase } from "../../database/src/index.js";
import { ProjectService } from "./project-service.js";

const directories: string[] = [];
const services: ProjectService<ProjectDatabase>[] = [];

afterEach(async () => {
  // Release project resources before removing only this suite's temporary directories.
  for (const service of services.splice(0)) await service.close();
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== path.resolve(tmpdir()))
      throw new Error("Unexpected cleanup target.");
    await rm(directory, { recursive: true, force: true });
  }
});

it("waits for accepted work and rejects document writes queued during shutdown", async () => {
  // Protect the close boundary against new and not-yet-started work.
  // 1. Start accepted work that must settle before the project database closes.
  // 2. Queue a document write and close the runtime before that write starts.
  // 3. Confirm the write never happens and the accepted task settles before close completes.
  const root = await createDirectory();
  const service = new ProjectService(TEST_PROJECT_OPTIONS);
  services.push(service);
  await service.create(path.join(root, "closing.cleo"));
  const runtime = await service.open(path.join(root, "closing.cleo"));
  let started = (): void => undefined;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const accepted = runtime.startTask(async ({ signal }) => {
    started();
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    return await runtime.materials.list();
  });
  await ready;
  const queued = runtime.startTask(
    async () => await runtime.documents.save("late.md", "不得在关闭后写入"),
  );
  const rejectedWrite = expect(queued.promise).rejects.toMatchObject({
    code: "GENERATION_CANCELLED",
  });
  const closing = service.close();
  expect(() => runtime.startTask(async () => [])).toThrow();
  await rejectedWrite;
  expect(await accepted.promise).toEqual([]);
  await closing;
  expect(await new ProjectService(TEST_PROJECT_OPTIONS).status(runtime.project.root)).toMatchObject(
    {
      documentCount: 0,
    },
  );
});

async function createDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "cleodoc-m1-"));
  directories.push(directory);
  return directory;
}
