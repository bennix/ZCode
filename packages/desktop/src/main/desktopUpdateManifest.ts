import type { UpdateFileInfo, UpdateInfo } from "electron-updater";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 旧 path/sha2 格式继续兼容；把实际验证的字段组装成 UpdateInfo，避免把整份 YAML 强转。 */
export function normalizeDesktopUpdateManifest(value: unknown): UpdateInfo {
  if (!isRecord(value) || typeof value.version !== "string")
    throw new Error("Invalid update manifest version");
  const rawFiles =
    Array.isArray(value.files) && value.files.length > 0
      ? value.files
      : typeof value.path === "string"
        ? [{ url: value.path, sha512: value.sha512, sha2: value.sha2 }]
        : [];
  if (!rawFiles.length) throw new Error("Manifest update info does not contain files or path");
  const files: UpdateFileInfo[] = rawFiles.map((file: unknown) => {
    if (
      !isRecord(file) ||
      typeof file.url !== "string" ||
      !(
        (typeof file.sha512 === "string" && file.sha512) ||
        (typeof file.sha2 === "string" && file.sha2)
      )
    )
      throw new Error("Invalid update manifest file or checksum");
    return { ...file, url: file.url, sha512: typeof file.sha512 === "string" ? file.sha512 : "" };
  });
  return {
    ...value,
    version: value.version,
    files,
    path: typeof value.path === "string" ? value.path : files[0]!.url,
    sha512: typeof value.sha512 === "string" ? value.sha512 : files[0]!.sha512,
    releaseDate: typeof value.releaseDate === "string" ? value.releaseDate : "",
  };
}
