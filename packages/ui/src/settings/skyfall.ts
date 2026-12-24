import type { McpServerConfig } from "@zcode/shared";

export async function connectSkyfall(
  launch: () => Promise<string | null>,
  canAdd: () => boolean,
  save: (config: McpServerConfig) => Promise<void>,
) {
  const command = await launch();
  if (!command) throw new Error("Skyfall could not start");
  if (canAdd()) await save({ type: "stdio", command, args: ["--mcp"] });
}
