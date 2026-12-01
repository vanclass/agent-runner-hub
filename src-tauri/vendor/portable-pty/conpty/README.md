# Microsoft ConPTY redistributable

## 문서 목적

Hub에 포함된 Microsoft ConPTY 바이너리의 원본 패키지와 재배포 라이선스를 기록한다.

The bundled DLLs and console hosts come from Microsoft's [Terminal v1.25.3131.0 release](https://github.com/microsoft/terminal/releases/tag/v1.25.3131.0). Use the [release archive](https://github.com/microsoft/terminal/releases/download/v1.25.3131.0/Microsoft.Windows.Console.ConPTY.1.25.261109001.nupkg) with SHA-256 `2d4f846e9b59ab85977d4d15022c696b36e5400f6320608be1c75d3d0195fee7`. The NuGet gallery archive for this version has a different digest.

For each of `x64`, `x86`, and `arm64`, the DLL comes from `runtimes/win-<arch>/native/conpty.dll` and the host from `build/native/runtimes/<arch>/OpenConsole.exe`. Keep each pair from the same verified archive. [LICENSE](LICENSE) is the Microsoft MIT notice from the [release source revision](https://github.com/microsoft/terminal/blob/f88b209f1e57e1d8ca35977260c3cddacccaeb31/LICENSE).
