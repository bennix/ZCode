import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { FunAsrReply } from "@zcode/shared";
import { createFunAsrWorker, localPython } from "./funAsrRuntime.js";
import manifest from "./funAsrModel.json" with { type: "json" };

const exec = promisify(execFile);
const model = manifest.model;
const files = manifest.files;
const packages = [
  "funasr-onnx==0.4.12",
  "numpy==1.26.4",
  "onnxruntime==1.22.1",
  "kaldi-native-fbank==1.24.0",
];
let installing: Promise<FunAsrReply> | undefined;

// 已安装的 Windows 包应当完全离线；即使安装受损也不能落入下载和创建 venv 的分支。
export async function bundledFunAsrStatus(root: string): Promise<FunAsrReply> {
  const scripts = join(root, "venv", "Scripts");
  try {
    const required = [
      "python311.dll",
      "python311.zip",
      "python311._pth",
      "msvcp140.dll",
      "msvcp140_1.dll",
      "vcruntime140.dll",
      "vcruntime140_1.dll",
      "packages/funasr_onnx/paraformer_online_bin.py",
      "packages/onnxruntime/capi/onnxruntime_pybind11_state.pyd",
      "packages/numpy/__init__.py",
      "packages/kaldi_native_fbank/lib/_kaldi_native_fbank.cp311-win_amd64.pyd",
    ];
    const info = await Promise.all(required.map((file) => stat(join(scripts, file))));
    if (
      info.every((f) => f.isFile() && f.size > 0) &&
      (await funAsrStatus(root, true)).state === "ready"
    )
      return { state: "bundleReady" };
  } catch {
    // 缺少任何随包运行文件都提示用户修复安装。
  }
  return { state: "bundleDamaged" };
}

export async function funAsrStatus(root: string, windowsBundle = false): Promise<FunAsrReply> {
  if (installing) return { state: "installing" };
  try {
    await Promise.all([
      stat(windowsBundle ? join(root, "venv", "Scripts", "python.exe") : localPython(root)),
      stat(join(root, "ready")),
    ]);
    for (const [name, { size }] of Object.entries(files))
      if ((await stat(join(root, "model", name))).size !== size) return { state: "missing" };
    return { state: "ready" };
  } catch {
    return { state: "missing" };
  }
}
// NumPy 1.26.4 没有 Windows ARM64 轮子。只让转写进程使用 x64 解释器，
// Windows 11 ARM 由系统兼容层运行；通过解释器自身检查，不能按 Electron 的位数猜测。
export function pythonPlan(platform: NodeJS.Platform) {
  const windows = platform === "win32";
  return {
    uvVersion: windows ? "cpython-3.11-windows-x86_64-none" : "3.11",
    accepts(output: string) {
      const [version, target] = output.trim().split(/\s+/u);
      return !!version && /^3\.1[012]$/u.test(version) && (!windows || target === "win-amd64");
    },
  };
}

function installedPythons(): string[][] {
  if (process.platform !== "win32")
    return [
      "python3.11",
      "python3.12",
      "python3.10",
      "python3",
      "/opt/homebrew/bin/python3.11",
      "/usr/local/bin/python3.11",
    ].map((tool) => [tool]);
  const paths = [
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs", "Python"),
    process.env.ProgramFiles,
  ];
  return ["3.11", "3.12", "3.10"]
    .flatMap((version) => [
      ["py", "-" + version + "-64"],
      ["py", "-" + version],
      ...paths.flatMap((path) =>
        path ? [[join(path, "Python" + version.replace(".", ""), "python.exe")]] : [],
      ),
    ])
    .concat([["python"]]);
}

async function setupPython(root: string) {
  const options = { cwd: root, windowsHide: true, timeout: 600000 };
  const env = join(root, "venv");
  const python = localPython(root);
  const plan = pythonPlan(process.platform);
  const compatible = async (tool: string, args: string[] = []) => {
    const result = await exec(
      tool,
      [
        ...args,
        "-I",
        "-c",
        "import sys,sysconfig;print('%d.%d'%sys.version_info[:2], sysconfig.get_platform())",
      ],
      options,
    ).catch(() => null);
    return !!result && plan.accepts(result.stdout);
  };
  const uv = process.platform === "win32" ? "uv.exe" : "uv";
  const candidates = [join(homedir(), ".local", "bin", uv), uv];
  if (process.platform === "darwin") candidates.push("/opt/homebrew/bin/uv", "/usr/local/bin/uv");
  let failed = false;
  for (const tool of candidates) {
    if (!(await exec(tool, ["--version"], options).catch(() => null))) continue;
    const created = await exec(
      tool,
      ["venv", "--allow-existing", "--python", plan.uvVersion, env],
      options,
    ).catch(() => null);
    if (created && (await compatible(python))) {
      await exec(tool, ["pip", "install", "--python", python, ...packages], options);
      return true;
    }
    failed = !created;
    break;
  }
  for (const [exe, ...args] of installedPythons()) {
    if (!exe || !(await compatible(exe, args))) continue;
    await exec(exe, [...args, "-I", "-m", "venv", env], options);
    if (!(await compatible(python))) return false;
    await exec(
      python,
      ["-I", "-m", "pip", "install", "--disable-pip-version-check", ...packages],
      options,
    );
    return true;
  }
  if (failed) throw Error("environment");
  return false;
}

async function installFile(
  root: string,
  name: string,
  size: number,
  expected: string,
  download: typeof fetch,
) {
  const target = join(root, "model", name);
  if ((await stat(target).catch(() => null))?.size === size) {
    const hash = createHash("sha256");
    for await (const part of createReadStream(target)) hash.update(part);
    if (hash.digest("hex") === expected) return;
  }
  const response = await download(
    "https://www.modelscope.cn/models/" + model + "/resolve/master/" + name,
    { signal: AbortSignal.timeout(300000), credentials: "omit" },
  );
  if (!response.ok || !response.body) throw Error("download");
  const file = await open(target + ".part", "w", 0o600);
  const hash = createHash("sha256");
  let length = 0;
  try {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > size) {
        await reader.cancel();
        throw Error("size");
      }
      hash.update(value);
      await file.writeFile(value);
    }
  } finally {
    await file.close();
  }
  if (length !== size || hash.digest("hex") !== expected) throw Error("hash");
  await rename(target + ".part", target);
}

export function installFunAsr(root: string, download: typeof fetch = fetch): Promise<FunAsrReply> {
  if (installing) return installing;
  async function prepare(): Promise<FunAsrReply> {
    await mkdir(join(root, "model"), { recursive: true, mode: 0o700 });
    await rm(join(root, "ready"), { force: true });
    if (!(await setupPython(root))) return { state: "python" };
    for (const [name, { size, sha256: hash }] of Object.entries(files))
      await installFile(root, name, size, hash, download);
    const check = createFunAsrWorker(root);
    try {
      if ((await check.ready).state !== "ready") return { state: "failed" };
      await writeFile(join(root, "ready"), "1");
      return { state: "ready" };
    } finally {
      check.stop();
    }
  }
  installing = prepare()
    .catch((): FunAsrReply => ({ state: "download" }))
    .finally(() => {
      installing = undefined;
    });
  return installing;
}
