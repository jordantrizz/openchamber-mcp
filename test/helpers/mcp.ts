import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Config } from "../../src/config.js";
import { createServer, type Deps } from "../../src/server.js";

export async function connect(config: Config, deps?: Partial<Deps>): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer(config, deps);
  await server.connect(serverTransport);
  const client = new Client({ name: "openchamber-mcp-test", version: "0.0.0" });
  await client.connect(clientTransport);
  return client;
}

export async function callJson(client: Client, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string }>;
  const textItem = content.find((item) => item.type === "text");
  if (!textItem?.text) {
    throw new Error(`Tool ${name} returned no text content`);
  }
  return JSON.parse(textItem.text);
}
