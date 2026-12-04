# Desktop CI

## 문서 목적

독립 프로젝트에서 Windows 및 macOS 네이티브 검사를 실행하는 선택형 CI 템플릿을 설명합니다.

## Select and run

Apply Tauri 2, select **Desktop CI** under **Add-ons → BuildWeave settings**, then Review/Apply. Runner installs and updates `.github/workflows/desktop.yml` and its CI consumer through ordinary managed reconciliation. A conflicting workflow path requires explicit resolution. The local BuildWeave executable and its module selection are independent of the portable CI package.

The native matrix pairs Windows x64 with `windows-2022`, Apple Silicon with `macos-15`, and Intel with `macos-15-intel`. Explicit target triples avoid treating `macos-latest` as an Intel selector. Hosted-runner availability and images can change independently of this template.

Compose both ZIPs from the exact BuildWeave revision named in the reviewed workflow. Use the consuming Runner Project ID in place of PROJECT and set `PYTHONPATH` to that producer checkout's `src`.

```text
python -B -m buildweave.cli package --project-id PROJECT --module web-app --build-target web-app:windows-tauri --language-mode en --output windows/package.zip
python -B -m buildweave.cli package --project-id PROJECT --module web-app --build-target web-app:macos-tauri --language-mode en --output macos/package.zip
```

The consumer expects two existing artifacts in a run of the same private GitHub repository. Name them `buildweave-REVISION-windows-tauri` and `buildweave-REVISION-macos-tauri`, each containing its respective `package.zip`. Set `BUILDWEAVE_PORTABLE_RUN_ID`, `BUILDWEAVE_PORTABLE_WINDOWS_SHA256` and `BUILDWEAVE_PORTABLE_MACOS_SHA256` from the authorized delivery. Artifact names and the SHA-256 values bind that delivery to the selected revision. Replenish expired artifacts through the repository's authorized package delivery. Keep portable source packages private.

The job installs locked npm dependencies and runs the existing Tauri Rust checks and tests. BuildWeave builds and validates the frontend during native packaging. The CI consumer verifies package identity and invokes the installed `run.pyz --build web-app --target TARGET --prepare --json`. It keeps stdin open until settlement and streams stderr independently. The uploaded tar contains the exact successful result and its returned products. It preserves executable modes and links in macOS application bundles.

Run the workflow through push, pull request or workflow_dispatch. Public repositories, fork pull requests and runs without configured private delivery execute the frontend and Rust checks and report packaging as unavailable. Only eligible private runs download the ZIPs and package products. A missing or expired artifact fails retrieval. A local packaging check or controlled workflow test does not establish actual Windows or macOS hosted execution, installer behavior, signing or notarization.
