import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";

const exec = promisify(execFile);

export async function stageWindowsFunAsr(resources) {
  const options = { cwd: import.meta.dirname, windowsHide: true, timeout: 1200000 };
  // 只有构建机使用系统 Python 解包。安装后始终使用内置解释器，不能把构建机的 venv 复制进应用。
  await exec(
    process.platform === "win32" ? "python.exe" : "python3",
    ["-I", "stage-windows-funasr.py", resources],
    options,
  );
  await exec(
    process.execPath,
    ["--import", "tsx", join(import.meta.dirname, "verify-windows-funasr.mjs"), resources],
    options,
  );
}
