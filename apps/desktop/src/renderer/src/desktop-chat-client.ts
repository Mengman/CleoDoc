import type {
  CleoDocDesktopApi,
  DesktopChatMessageEvent,
  DesktopSessionActionResult,
  SendDesktopChatMessageResult,
} from "../../shared/desktop-api.js";

export interface DesktopChatRequest<Result> {
  readonly requestId: string;
  readonly result: Promise<Result>;
}

export class DesktopChatClient {
  constructor(
    private readonly api: Pick<
      CleoDocDesktopApi,
      "sendChatMessage" | "compactSession" | "onChatMessageEvent"
    >,
  ) {}

  continueSession(
    projectId: string,
    sessionId: string,
    prompt: string,
    onEvent: (event: DesktopChatMessageEvent) => void,
  ): DesktopChatRequest<SendDesktopChatMessageResult> {
    return this.bind(projectId, sessionId, onEvent, (requestId) =>
      this.api.sendChatMessage({ projectId, sessionId, requestId, prompt }),
    );
  }

  compactSession(
    projectId: string,
    sessionId: string,
    onEvent: (event: DesktopChatMessageEvent) => void,
  ): DesktopChatRequest<DesktopSessionActionResult> {
    return this.bind(projectId, sessionId, onEvent, (requestId) =>
      this.api.compactSession({ projectId, sessionId, requestId }),
    );
  }

  private bind<Result>(
    projectId: string,
    sessionId: string,
    onEvent: (event: DesktopChatMessageEvent) => void,
    invoke: (requestId: string) => Promise<Result>,
  ): DesktopChatRequest<Result> {
    // Subscribe before invocation and route only the exact project, session and request.
    const requestId = crypto.randomUUID();
    const dispose = this.api.onChatMessageEvent((event) => {
      // Forward only events matching this project, native session and command.
      if (
        event.projectId === projectId &&
        event.sessionId === sessionId &&
        event.requestId === requestId
      )
        onEvent(event);
    });
    const result = Promise.resolve()
      .then(() => invoke(requestId))
      .finally(dispose);
    return { requestId, result };
  }
}
