import type { ComputerApplicationContext } from "@zcode/shared";
import type { MentionItem } from "@/mentions/mentionTypes.js";

export const COMPUTER_APP_SCHEME = "computer-app://target?";
export function parseComputerApplicationUri(uri: string): ComputerApplicationContext | null {
  if (!uri.startsWith(COMPUTER_APP_SCHEME) || uri.length > 12000) return null;
  const params = new URLSearchParams(uri.slice(COMPUTER_APP_SCHEME.length));
  const name = params.get("name") ?? "";
  const pid = Number(params.get("pid"));
  const platform = params.get("platform") ?? "";
  const capturedAt = Number(params.get("capturedAt"));
  const bundleId = params.get("bundleId") || undefined;
  const executablePath = params.get("executablePath") || undefined;
  if (
    !name.trim() ||
    name.length > 256 ||
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    !["darwin", "win32", "linux"].includes(platform) ||
    !Number.isSafeInteger(capturedAt) ||
    capturedAt <= 0 ||
    (bundleId?.length ?? 0) > 512 ||
    (executablePath?.length ?? 0) > 2048
  )
    return null;
  return {
    name,
    pid,
    platform,
    capturedAt,
    ...(bundleId ? { bundleId } : {}),
    ...(executablePath ? { executablePath } : {}),
  };
}
export function computerApplicationMention(app: ComputerApplicationContext): MentionItem {
  const params = new URLSearchParams();
  for (const key of [
    "name",
    "pid",
    "platform",
    "capturedAt",
    "bundleId",
    "executablePath",
  ] as const) {
    const value = app[key];
    if (value !== undefined) params.set(key, String(value));
  }
  const uri = COMPUTER_APP_SCHEME + params.toString();
  if (!parseComputerApplicationUri(uri)) throw new Error("Invalid application context");
  const label = app.name.replaceAll("\\", "\\\\").replaceAll("[", "\\[").replaceAll("]", "\\]");
  return {
    id: `application:${app.platform}:${app.pid}`,
    category: "applications",
    label: app.name,
    description: app.bundleId ?? app.executablePath ?? String(app.pid),
    value: uri,
    markdown: `[${label}](${uri})`,
  };
}
export function hasComputerApplication(prompt: string, app: ComputerApplicationContext): boolean {
  return [...prompt.matchAll(/computer-app:\/\/target\?[^)\s]+/g)].some(([uri]) => {
    const target = parseComputerApplicationUri(uri);
    return (
      target?.platform === app.platform &&
      target.pid === app.pid &&
      target.name === app.name &&
      target.bundleId === app.bundleId &&
      target.executablePath === app.executablePath
    );
  });
}
