"""Run the matched native comparison on the existing GitHub macOS lane."""
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile


SOURCE = Path(__file__).resolve().parent
ROOT = SOURCE.parents[2]
OUTPUT = ROOT / "temp" / "native-probe"


def launch(binary, directory, mode):
    case_root = directory / mode
    case_root.mkdir()
    output = case_root / "events.log"
    with output.open("wb") as log:
        try:
            process = subprocess.run([binary], cwd=case_root, stdout=log, stderr=subprocess.STDOUT, timeout=45)
            result = process.returncode
        except subprocess.TimeoutExpired:
            result = "timed out"
    lines = output.read_text(encoding="utf-8", errors="replace").splitlines()
    image = case_root / "textarea-hover.png"
    if "HOVER_CAPTURE_REQUEST_SETTLED_BEFORE_RELEASE true" in lines and image.is_file():
        shutil.copyfile(image, OUTPUT / f"{mode}-textarea-hover.png")
    for line in lines:
        print(f"{mode}: {line}", flush=True)
    stages = []
    drops = []
    for line in lines:
        if line.startswith("DRAG_FIXTURE "):
            stages.append(json.loads(line.removeprefix("DRAG_FIXTURE ")))
        elif line.startswith("TAURI_DROP "):
            drops.append(json.loads(line.removeprefix("TAURI_DROP ")))
    return result, stages, drops, "ESCAPE_BEFORE_RELEASE true" in lines


def compare(mode, result, stages, drops, escape_before_release):
    by_stage = {entry["stage"]: entry for entry in stages}
    if result != 0 or [entry["stage"] for entry in stages] != [
        "ready", "source-began", "control", "source-began", "text",
        "source-began", "mixed", "source-began", "escape",
    ]:
        raise RuntimeError(f"{mode}: incomplete native sequence ({result})")
    if by_stage["control"]["operation"] != 1:
        raise RuntimeError(f"{mode}: AppKit control did not complete a copy")

    ready, text, mixed, escape = (by_stage[key] for key in ("ready", "text", "mixed", "escape"))
    if text["operation"] == 0 or mixed["operation"] != 1:
        raise RuntimeError(f"{mode}: native source did not report accepted text and file sessions")
    expected_state = (
        {"value": "LR", "drops": 0} if mode == "baseline"
        else {"value": ready["expectedText"], "drops": 1, "caret": len(ready["expectedText"]) - 1}
    )
    if any(text["renderer"].get(key) != value for key, value in expected_state.items()):
        raise RuntimeError(f"{mode}: unexpected textarea text-drop state {text['renderer']}")
    if mixed["renderer"] != text["renderer"]:
        raise RuntimeError(f"{mode}: mixed file delivery changed the textarea")
    paths = [event["paths"] for event in drops]
    expected = [[], ready["expectedPaths"]] if mode == "baseline" else [ready["expectedPaths"]]
    if paths != expected:
        raise RuntimeError(f"{mode}: unexpected ordered Tauri drop paths {paths}")
    if not escape_before_release or escape["operation"] != 0 or escape["renderer"] != mixed["renderer"]:
        raise RuntimeError(f"{mode}: Escape cancellation before mouse-up was not established")
    print(f"{mode}: AppKit control, native text, exact mixed paths and Escape matched expectations", flush=True)


def run(directory):
    crate = directory / "crate"
    shutil.copytree(SOURCE, crate)
    (crate / "icons").mkdir()
    shutil.copyfile(ROOT / "src-tauri" / "icons" / "icon.png", crate / "icons" / "icon.png")
    env = dict(os.environ, HUB_DRAG_FIXTURE_NATIVE=str(directory), CARGO_TARGET_DIR=str(directory / "target"))
    library = directory / "libHubDragFixture.dylib"
    subprocess.run([
        "xcrun", "swiftc", "-swift-version", "5", "-emit-library", str(crate / "DragFixture.swift"),
        "-Xlinker", "-install_name", "-Xlinker", str(library), "-o", str(library),
    ], check=True, timeout=60)
    cargo = dict(cwd=crate, env=env, check=True)
    graph = json.loads(subprocess.check_output(["cargo", "metadata", "--format-version", "1"], cwd=crate, env=env))
    wry = [pkg for pkg in graph["packages"] if pkg["name"] == "wry"]
    if len(wry) != 1 or wry[0]["version"] != "0.57.4" or not wry[0]["source"].startswith("registry+"):
        raise RuntimeError("unexpected Wry source in baseline")
    print("Pinned native dependencies:", {pkg["name"]: pkg["version"] for pkg in graph["packages"]
                                          if pkg["name"] in {"tauri", "tauri-runtime-wry", "wry"}}, flush=True)
    subprocess.run(["cargo", "build", "--locked"], **cargo)
    binary = directory / "target" / "debug" / "macos-drag-fixture"
    baseline = launch(binary, directory, "baseline")
    if not any(entry["stage"] == "control" for entry in baseline[1]):
        raise RuntimeError("AppKit positive control unestablished; no candidate drag attempted")
    failures = []
    try:
        compare("baseline", *baseline)
    except RuntimeError as error:
        failures.append(str(error))

    candidate = directory / "wry"
    shutil.copytree(Path(wry[0]["manifest_path"]).parent, candidate)
    patch = ["git", "apply", "--directory", candidate.relative_to(ROOT).as_posix(), crate / "wry-file-only.patch"]
    drop_source = candidate / "src" / "wkwebview" / "drag_drop.rs"
    baseline_bytes = drop_source.read_bytes()
    subprocess.run(patch, cwd=ROOT, check=True)
    if drop_source.read_bytes() == baseline_bytes:
        raise RuntimeError("candidate patch did not change the isolated Wry source")
    patch_config = "patch.crates-io.wry.path=" + json.dumps(str(candidate))
    subprocess.run(["cargo", "build", "--offline", "--config", patch_config], **cargo)
    try:
        compare("candidate", *launch(binary, directory, "candidate"))
    except RuntimeError as error:
        failures.append(str(error))
    if failures:
        raise RuntimeError("\n".join(failures))


if __name__ == "__main__":
    if os.environ.get("GITHUB_ACTIONS") != "true" or platform.system() != "Darwin" or platform.machine() != "arm64":
        raise SystemExit("This probe posts desktop input only in the opted-in Apple Silicon Actions job.")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="macos-drag-fixture-", dir=OUTPUT.parent) as scratch:
        run(Path(scratch))
