#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerProjectTools } from "./tools/project-tools.js";
import { registerCompTools } from "./tools/comp-tools.js";
import { registerLayerTools } from "./tools/layer-tools.js";
import { registerAnimationTools } from "./tools/animation-tools.js";
import { registerRenderTools } from "./tools/render-tools.js";
import { registerAutoCutAndCaptionTools } from "./tools/autocut-tools.js";
import { registerAdvancedTools } from "./tools/advanced-tools.js";
import { registerGeneratorTools } from "./tools/generator-tools.js";

export function createServer() {
  const server = new McpServer({
    name: "after-effects-2022",
    version: "1.2.0"
  });

  registerProjectTools(server);
  registerCompTools(server);
  registerLayerTools(server);
  registerAnimationTools(server);
  registerRenderTools(server);
  registerAutoCutAndCaptionTools(server);
  registerAdvancedTools(server);
  registerGeneratorTools(server);

  return server;
}

async function main() {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal error in after-effects-mcp:", err);
  process.exit(1);
});
