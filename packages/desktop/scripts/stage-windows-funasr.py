"""Assemble the relocatable Windows CPU recognizer without invoking downloaded setup code."""

import hashlib
import json
import os
import shutil
import struct
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOCK = json.loads((HERE / "windows-funasr.lock.json").read_text("utf8"))
MODEL = json.loads((HERE.parent / "src/main/funAsrModel.json").read_text("utf8"))
CACHE = Path(os.getenv("ZENCODE_FUNASR_CACHE", Path.home() / ".cache/zen-funasr-build"))


def digest(path):
    with path.open("rb") as src:
        sha = hashlib.sha256()
        for chunk in iter(lambda: src.read(1024 * 1024), b""):
            sha.update(chunk)
        return sha.hexdigest()


def artifact(url, sha):
    # 只复用摘要一致的文件，缓存和下载路径不能向成品注入其他脚本。
    name = url.rsplit("/", 1)[1]
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = CACHE / name
    if dest.is_file() and digest(dest) == sha:
        return dest
    if os.getenv("ZENCODE_FUNASR_OFFLINE") == "1":
        raise RuntimeError(f"Offline cache missing or invalid: {name}")
    with tempfile.NamedTemporaryFile(dir=CACHE, delete=False) as handle:
        temp = Path(handle.name)
    try:
        for attempt in range(3):
            try:
                with urllib.request.urlopen(url, timeout=180) as response, temp.open("wb") as out:
                    shutil.copyfileobj(response, out, 1024 * 1024)
                break
            except OSError:
                if attempt == 2:
                    raise
        if digest(temp) != sha:
            raise ValueError(f"SHA256 mismatch for {name}")
        temp.replace(dest)
    finally:
        temp.unlink(missing_ok=True)
    return dest


def write(target, rel, data):
    path = (target / rel).resolve()
    path.relative_to(target.resolve())
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def unpack(key, archive, scripts):
    packages = scripts / "packages"
    if key.startswith("jieba=="):
        with tarfile.open(archive) as source:
            for entry in source:
                _, _, name = entry.name.partition("/")
                if entry.isfile() and name.startswith("jieba/") and name.endswith((".py", "dict.txt")):
                    write(packages, name, source.extractfile(entry).read())
        shutil.copyfile(HERE / "jieba.LICENSE", packages / "jieba/LICENSE")
        return
    with zipfile.ZipFile(archive) as source:
        for entry in source.infolist():
            name = entry.filename
            if entry.is_dir() or name.endswith(".whl"):
                continue
            if key.startswith("python=="):
                write(scripts, name, source.read(entry))
            elif key.startswith("msvc-runtime=="):
                if ".data/data/Scripts/" in name and Path(name).name in (
                    "msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll"
                ):
                    write(scripts, Path(name).name, source.read(entry))
                elif name.endswith("/LICENSE"):
                    write(scripts, "MSVC-LICENSE.txt", source.read(entry))
            elif not {"tests", "__pycache__"}.intersection(Path(name).parts):
                write(packages, name, source.read(entry))


def check_binary(path):
    with path.open("rb") as source:
        if source.read(2) != b"MZ":
            raise ValueError(path)
        source.seek(60)
        source.seek(struct.unpack("<I", source.read(4))[0])
        if source.read(6) != b"PE\0\0\x64\x86":
            raise ValueError(f"Expected x64 Windows runtime: {path.name}")


def prepare(resources):
    root = resources / "funasr/online-onnx-v1"
    root.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root.parent) as temp:
        stage = Path(temp) / "runtime"
        scripts = stage / "venv/Scripts"
        for key, asset in LOCK.items():
            unpack(key, artifact(asset["url"], asset["sha256"]), scripts)
        # 嵌入版解释器只读相对目录，不继承系统 Python 或当前工作目录的第三方包。
        (scripts / "python311._pth").write_text("python311.zip\n.\npackages\n", "ascii")
        (stage / "model").mkdir()
        for name, details in MODEL["files"].items():
            size, sha = details["size"], details["sha256"]
            url = "https://www.modelscope.cn/models/" + MODEL["model"] + "/resolve/master/" + name
            path = artifact(url, sha)
            if path.stat().st_size != size:
                raise ValueError(name)
            shutil.copyfile(path, stage / "model" / name)
        apache = next((scripts / "packages").glob("kaldi_native_fbank-*.dist-info/LICENSE"))
        shutil.copyfile(apache, stage / "Apache-2.0.txt")
        notes = [
            "ZenCode offline speech recognition for Windows",
            "ModelScope " + MODEL["model"] + " (Apache-2.0)",
            "SentencePiece (Apache-2.0), https://github.com/google/sentencepiece",
            "Python and VC runtime licenses are in venv/Scripts. Package licenses are under packages.",
            *[key + " " + asset["url"] for key, asset in LOCK.items()],
        ]
        (stage / "NOTICE.txt").write_text("\n".join(notes) + "\n", "utf8")
        for file in scripts.rglob("*"):
            if file.suffix.lower() in (".exe", ".dll", ".pyd"):
                check_binary(file)
        (stage / "ready").write_text("1", "ascii")
        if root.exists():
            shutil.rmtree(root)
        stage.rename(root)
    print("Windows offline speech resources verified", flush=True)


if __name__ == "__main__":
    prepare(Path(sys.argv[1]).resolve())
