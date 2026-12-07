"""Consume the reviewed portable package and archive the exact CI publication."""
import argparse
from contextlib import nullcontext
import hashlib
import json
import os
from pathlib import Path
from shutil import which
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
from zipfile import ZipFile


APP = Path(".project-config/tools/buildweave")


def install(root, package, project_id, target):
    with package.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != os.environ["BUILDWEAVE_PACKAGE_SHA256"]:
            raise ValueError("Portable BuildWeave package differs from the pinned SHA-256.")
        stream.seek(0)
        with ZipFile(stream) as bundle:
            manifest = json.loads(bundle.read((APP / "manifest.json").as_posix()))
            distribution = manifest["distribution"]
            if (
                manifest["project_id"] != project_id
                or [module["id"] for module in manifest["modules"]] != ["web-app"]
                or distribution["build_targets"] != [f"web-app:{target}"]
                or distribution["delivery_mode"] != "source"
                or distribution["platform"] != "portable"
                or distribution["language_mode"] != "en"
            ):
                raise ValueError("Expected the portable BuildWeave selection for this Project and CI target.")
            bundle.extractall(root)


def build(root, target):
    command = [sys.executable, "-B", str(APP / "run.pyz"),
               "--build", "web-app", "--target", target, "--prepare", "--json"]
    cargo_shim = TemporaryDirectory(prefix="hub-macos-cargo-") if target == "macos-tauri" else nullcontext()
    with cargo_shim as directory:
        env = None
        if directory is not None:
            cargo = which("cargo")
            if cargo is None:
                raise RuntimeError("The macOS CI build requires Cargo on PATH.")
            # Portable BuildWeave owns its backend staging. Resolve the patch from that copy.
            shim = Path(directory) / "cargo"
            shim.write_text(
                '#!/bin/sh\n'
                'if [ -f .cargo/wry-macos.toml ]; then\n'
                '  exec "$HUB_CI_CARGO" --config "$PWD/.cargo/wry-macos.toml" "$@"\n'
                'fi\n'
                'exec "$HUB_CI_CARGO" "$@"\n',
                encoding="utf-8", newline="\n",
            )
            shim.chmod(0o700)
            env = {**os.environ, "HUB_CI_CARGO": cargo, "PATH": directory + os.pathsep + os.environ["PATH"]}
        # communicate() closes stdin before settlement, which requests cancellation.
        with subprocess.Popen(command, cwd=root, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
            output = child.stdout.read()
            if child.wait():
                raise subprocess.CalledProcessError(child.returncode, command)
    return json.loads(output)


def archive_publication(root, target, project_id, result, destination):
    publication = Path(result["result"])
    reference = APP / "output" / result["execution_id"] / "result.json"
    if (
        result["schema_version"] != "buildweave-build-result-v1"
        or result["status"] != "verified"
        or Path(result["publication_reference"]) != reference
        or publication != root / reference
        or not publication.is_relative_to(root / APP / "output")
        or publication.resolve(strict=True) != publication
    ):
        raise ValueError("BuildWeave did not return an exact verified publication.")
    record = json.loads(publication.read_bytes())
    if (
        record["schema_version"] != "buildweave-output-v2"
        or record["status"] != "verified"
        or record["project_id"] != project_id
        or record["module"] != "web-app"
        or record["target"] != target
        or record["execution_id"] != result["execution_id"]
        or record["source_sha256"] != result["source_sha256"]
        or not record["products"]
    ):
        raise ValueError("The retained BuildWeave result does not match this CI build.")
    products = []
    for product in record["products"]:
        relative = Path(product["path"])
        path = publication.parent / relative
        if (
            not relative.is_relative_to("artifact")
            or ".." in relative.parts
            or path.resolve(strict=True) != path
        ):
            raise ValueError("BuildWeave returned a product outside the publication.")
        products.append((path, relative))
    if result["products"] != [
        {**product, "path": str(path)} for product, (path, _) in zip(record["products"], products)
    ]:
        raise ValueError("Returned products differ from the retained publication.")
    with tarfile.open(destination, "x:gz") as archive:
        archive.add(publication, arcname="result.json")
        for path, relative in products:
            archive.add(path, arcname=relative.as_posix())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=("windows-tauri", "macos-tauri"))
    parser.add_argument("package", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    root = Path.cwd().resolve()
    project_id = json.loads((root / ".project-config/project.json").read_bytes())["project_name"]
    install(root, args.package, project_id, args.target)
    result = build(root, args.target)
    archive_publication(root, args.target, project_id, result, args.archive)


if __name__ == "__main__":
    main()
