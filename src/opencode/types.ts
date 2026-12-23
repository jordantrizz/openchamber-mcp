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
  agent?: string;
  model?: string;
  variant?: string;
}

export type SessionState = "idle" | "busy" | "error" | "unknown";

export interface SessionStatus {
  id: string;
  state: SessionState;
  detail?: string;
  agent?: string;
  model?: string;
  variant?: string;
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

export interface AgentInfo {
  id: string;
  name?: string;
  description?: string;
  mode?: string;
  hidden?: boolean;
  model?: string;
}

export interface ModelInfo {
  model: string;
  name?: string;
  context?: number;
}

export interface CreateSessionInput {
  directory: string;
  title?: string;
  agent?: string;
  model?: string;
  lead?: boolean;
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
  getMessages(id: string, i?: { limit?: number; cursor?: string }): Promise<SessionMessage[]>;
  getMessagesPage(id: string, i?: { limit?: number; cursor?: string }): Promise<{ messages: SessionMessage[]; next?: string }>;
  getMessage(id: string, messageId: string): Promise<SessionMessage>;
  listAgents(i?: { directory?: string }): Promise<AgentInfo[]>;
  listModels(i?: { directory?: string }): Promise<ModelInfo[]>;
  getDefaultModel(i?: { directory?: string }): Promise<string | undefined>;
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
