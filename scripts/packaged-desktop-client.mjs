import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import { setTimeout as delay } from "node:timers/promises";

async function connectInspector(url) {
  // Connect only to the debugger endpoint printed by the isolated child process.
  // 1. Correlate protocol responses and record debugger startup state.
  // 2. Provide bounded evaluation in paused and running application contexts.
  // 3. Release the connection when the validation process finishes.
  const socket = new globalThis.WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const responses = new Map();
  const scripts = new Map();
  let paused;
  socket.addEventListener("message", (event) => {
    // Track response IDs and the application entry without forwarding protocol payloads to logs.
    const message = JSON.parse(event.data);
    if (message.id !== undefined) responses.set(message.id, message);
    if (message.method === "Debugger.scriptParsed")
      scripts.set(message.params.scriptId, message.params.url);
    if (message.method === "Debugger.paused") paused = message.params;
    if (message.method === "Debugger.resumed") paused = undefined;
  });
  async function command(method, params = {}) {
    // Match a bounded inspector request with its response, allowing concurrent UI operations.
    const id = ++nextId;
    if (process.env.CLEODOC_PACKAGED_TRACE === "1") console.log(`Packaged inspector: ${method}`);
    socket.send(JSON.stringify({ id, method, params }));
    const deadline = Date.now() + 180000;
    while (!responses.has(id)) {
      if (socket.readyState !== 1 || Date.now() > deadline)
        throw new Error(`Packaged application inspector did not complete ${method}`);
      await delay(25);
    }
    const response = responses.get(id);
    responses.delete(id);
    if (response.error) throw new Error(response.error.message);
    return response.result;
  }
  return {
    command,
    async waitForEntry(pattern) {
      // Resume bootstrap pauses until Electron reaches its actual application entry.
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        if (paused) {
          const frame = paused.callFrames[0];
          if (pattern.test(frame.url || scripts.get(frame.location.scriptId) || "")) return;
          paused = undefined;
          await command("Debugger.resume");
        }
        await delay(25);
      }
      throw new Error("Packaged application did not reach its production entry");
    },
    async bootstrap(expression) {
      // Install synchronous test transport hooks in the paused application's initialized context.
      const result = await command("Debugger.evaluateOnCallFrame", {
        callFrameId: paused.callFrames[0].callFrameId,
        expression,
        returnByValue: true,
      });
      if (result.exceptionDetails)
        throw new Error(
          result.exceptionDetails.exception?.description ?? result.exceptionDetails.text,
        );
    },
    async evaluate(expression) {
      // Evaluate against the isolated application's main process and propagate real failures.
      const result = await command("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails)
        throw new Error(
          result.exceptionDetails.exception?.description ?? result.exceptionDetails.text,
        );
      return result.result?.value;
    },
    close: () => socket.close(),
  };
}

export async function startPackagedDesktop(executable, directory, endpoint) {
  // Launch the actual packaged application without installing or changing a user's profile.
  // 1. Use an isolated software directory and a loopback debugger paused before startup.
  // 2. Hide native windows and substitute only dialogs and public Web transport fixtures.
  // 3. Resume the production main entry and expose its real renderer for validation.
  const environment = { ...process.env, CLEODOC_HOME: path.join(directory, "home") };
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment.ELECTRON_RENDERER_URL;
  const child = spawn(
    executable,
    [
      "--inspect-brk=127.0.0.1:0",
      `--user-data-dir=${path.join(directory, "profile")}`,
      "--disable-gpu",
    ],
    { env: environment, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  let logs = "";
  let spawnError;
  child.on("error", (error) => {
    spawnError = error;
  });
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk.toString();
  });
  let main;
  try {
    const deadline = Date.now() + 30000;
    while (!logs.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/u)) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || Date.now() > deadline)
        throw new Error(`Packaged application did not start its inspector: ${logs}`);
      await delay(50);
    }
    main = await connectInspector(
      logs.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/u)[1],
    );
    await main.command("Runtime.enable");
    await main.command("Debugger.enable");
    const entryPattern = "(?:app\\.asar/out/main/index|default_app\\.asar/main)\\.js$";
    await main.command("Debugger.setBreakpointByUrl", { lineNumber: 0, urlRegex: entryPattern });
    await main.command("Runtime.runIfWaitingForDebugger");
    await main.waitForEntry(new RegExp(entryPattern, "u"));
    await main.bootstrap(`(() => {
      const modules = process.getBuiltinModule('module');
      const require = modules.createRequire(${JSON.stringify(executable)});
      const electron = require('electron');
      globalThis.packagedValidation = { electron, dialogs: [], errors: [] };
      // Keep real Workers running instead of inheriting the validation bootstrap pause.
      process.execArgv = process.execArgv.filter(value => !value.startsWith('--inspect'));
      const workers = require('node:worker_threads');
      const NativeWorker = workers.Worker;
      workers.Worker = class extends NativeWorker {
        constructor(entry, options = {}) {
          super(entry, { ...options, execArgv: options.execArgv ?? process.execArgv });
        }
      };
      modules.syncBuiltinESMExports();
      electron.BrowserWindow.prototype.show = function () {};
      electron.dialog.showOpenDialog = async () => {
        const selected = packagedValidation.dialogs.shift();
        if (!selected) throw new Error('Unexpected native file dialog');
        return { canceled: false, filePaths: [selected] };
      };
      electron.app.on('web-contents-created', (_event, contents) => {
        contents.setBackgroundThrottling(false);
        contents.on('render-process-gone', (_e, details) => packagedValidation.errors.push(details.reason));
        contents.on('console-message', (details) => {
          if (details.level === 'error') packagedValidation.errors.push(details.message);
        });
      });
      const nativeFetch = globalThis.fetch;
      globalThis.fetch = async (input, options) => {
        // Route only fixed public samples and the isolated model service.
        const url = String(input);
        if (url.startsWith('https://mcp.exa.ai/mcp')) return Response.json({
          jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({
            results: [{ title: '灯塔公开资料', url: 'https://93.184.216.34/article', text: '航海与灯塔史料' }]
          }) }] }
        });
        if (url === 'https://93.184.216.34/article') return new Response(
          '<html><head><title>灯塔公开资料</title></head><body><article><h1>灯塔公开资料</h1><p>' + '守卫在暴风雨前收到一封信。'.repeat(1500) + '</p></article></body></html>',
          { headers: { 'content-type': 'text/html' } }
        );
        if (url === 'https://93.184.216.34/broken') return new Response(
          '<html><title>broken</title></html>', { headers: { 'content-type': 'text/html' } }
        );
        if (url.startsWith(${JSON.stringify(endpoint)})) return nativeFetch(input, options);
        throw new Error('Unexpected external request in packaged validation');
      };
    })()`);
    await main.command("Debugger.disable");
    return {
      main,
      renderer: (expression) =>
        main.evaluate(
          `packagedValidation.electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(expression)})`,
        ),
      async stop() {
        // Release the isolated project through the normal application quit path before forcing exit.
        try {
          await main.evaluate("setTimeout(() => packagedValidation.electron.app.quit(), 50); true");
          main.close();
          const deadline = Date.now() + 10000;
          while (child.exitCode === null && Date.now() < deadline) await delay(50);
        } finally {
          main.close();
          if (child.exitCode === null) child.kill();
          await writeFile(path.join(directory, "process.log"), logs);
        }
      },
    };
  } catch (error) {
    main?.close();
    child.kill();
    await writeFile(path.join(directory, "process.log"), logs);
    throw error;
  }
}

export async function waitForRenderer(client, expression, timeoutMs = 30000) {
  // Wait for observable production UI state without injecting project or agent implementations.
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await client.renderer(`Boolean(${expression})`)) return;
    await delay(50);
  }
  throw new Error(`Packaged renderer did not reach: ${expression}`);
}
