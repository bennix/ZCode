import { $createTextNode, type TextNode } from "lexical";
import { $createPromptMentionNode } from "./nodes/PromptMentionNode.js";
import {
  computerApplicationMention,
  parseComputerApplicationUri,
} from "@/lib/computerApplicationContext.js";

/** 同一恢复路径用于普通草稿和插件预填，防止应用标签在编辑历史消息时退化成裸 URI。 */
export function $restorePromptMentionNodes(line: string, includePlugins = false): TextNode[] {
  const nodes: TextNode[] = [];
  let cursor = 0;
  for (const match of line.matchAll(/\[((?:\\.|[^\]])*)\]\(([^)\s]+)\)/g)) {
    const uri = match[2] ?? "";
    const app = parseComputerApplicationUri(uri);
    const pluginId =
      includePlugins && /^plugin:\/\/[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/.test(uri)
        ? uri.slice("plugin://".length)
        : null;
    if (!app && !pluginId) continue;
    const start = match.index ?? 0;
    if (start > cursor) nodes.push($createTextNode(line.slice(cursor, start)));
    nodes.push(
      $createPromptMentionNode(
        app
          ? computerApplicationMention(app)
          : {
              id: `plugin:${pluginId}`,
              category: "plugins",
              label: (match[1] ?? "").replace(/^@/, "").replace(/\\(.)/g, "$1"),
              value: pluginId!,
              markdown: match[0],
              data: { pluginId: pluginId! },
            },
      ),
    );
    cursor = start + match[0].length;
  }
  if (cursor < line.length || nodes.length === 0) nodes.push($createTextNode(line.slice(cursor)));
  return nodes;
}
