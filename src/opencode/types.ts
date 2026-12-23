export interface OpenCodeHealth {
  ok: boolean;
  status?: number;
  version?: string;
  error?: string;
  reason?: "connection-refused" | "timeout" | "network";
}

export interface SessionInfo {
  id: string;
  title?: string;
  directory: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SessionState = "idle" | "busy" | "error" | "unknown";

export interface SessionStatus {
  id: string;
  state: SessionState;
  detail?: string;
}

export interface MessagePart {
  type: string;
  text?: string;
  tool?: string;
  output?: string;
}

export interface SessionMessage {
  id: string;
  role: "user" | "assistant" | string;
  createdAt?: string;
  parts: MessagePart[];
}

export interface CreateSessionInput {
  directory: string;
  title?: string;
  agent?: string;
  model?: string;
}

export interface PromptInput {
  text: string;
}

export interface OpenCodeClient {
  health(): Promise<OpenCodeHealth>;
  createSession(i: CreateSessionInput): Promise<SessionInfo>;
  listSessions(i?: { directory?: string }): Promise<SessionInfo[]>;
  sendPrompt(id: string, i: PromptInput): Promise<void>;
  getStatus(id: string): Promise<SessionStatus>;
  getMessages(id: string, i?: { limit?: number }): Promise<SessionMessage[]>;
  abort(id: string): Promise<void>;
}

export class OpenCodeError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "OpenCodeError";
    this.status = status;
  }
}
