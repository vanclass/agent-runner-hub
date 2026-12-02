import e from"node:fs/promises";import t from"node:path";import{createRequire as r}from"node:module"
;import{inspectEnvironment as i,prepareEnvironment as a}from"../environment.mjs";import{npm as o}from"../project.mjs"
;import{executable as n,command as s}from"./process.mjs";import{runtimeSelection as l}from"./selection.mjs"
;export const targetTriple="win32"===process.platform?"x86_64-pc-windows-msvc":void 0
;const c=t=>e.stat(t).then(e=>e.isFile(),()=>!1);function u(e,t){
if(!/^\d+\.\d+\.\d+$/.test(e||"")||!/^\d+\.\d+\.\d+$/.test(t||""))return!1
;const r=e.split(".").map(Number),i=t.split(".").map(Number);for(let e=0;e<3;e++)if(r[e]!==i[e])return r[e]>i[e]
;return!0}export async function windowsTools(r,i,{inspectWebview:a=!0}={}){
const o=process.env["ProgramFiles(x86)"]||process.env.ProgramFiles;if(!o)return{cpp:!1,sdk:!1,webview:!1}
;const n=t.join(o,"Microsoft Visual Studio/Installer/vswhere.exe");let l,u,d,p=!1,w=!1,m=!1,h={};if(await c(n)){
const a=await s(n,["-latest","-products","*","-requires","Microsoft.VisualStudio.Component.VC.Tools.x86.x64","-property","installationPath"],r,i)
;if(0===a.code&&a.output){const o=t.join(a.output,"VC/Tools/MSVC")
;for(const n of(await e.readdir(o).catch(()=>[])).sort().reverse()){const e=t.join(o,n,"bin/Hostx64/x64")
;if(await c(t.join(e,"cl.exe"))&&await c(t.join(e,"link.exe"))){const e=t.join(a.output,"Common7/Tools/VsDevCmd.bat")
;if(/["%!^\r\n]/.test(e))break
;const o=t.join(process.env.SystemRoot,"System32/cmd.exe"),l='""'+e+'" -no_logo -arch=x64 -host_arch=x64 >nul && set PATH && set INCLUDE && set LIB && set WindowsSdkDir && set WindowsSDKVersion"',c=await s(o,["/u","/d","/s","/c",l],r,i,{
windowsVerbatimArguments:!0,outputEncoding:"utf16le"
}),u=new Map(["PATH","INCLUDE","LIB","LIBPATH","WindowsSdkDir","WindowsSDKVersion"].map(e=>[e.toLowerCase(),e]))
;for(const e of c.output.split(/\r?\n/)){const t=e.indexOf("="),r=u.get(e.slice(0,t).toLowerCase())
;r&&(h[r]=e.slice(t+1))}p=0===c.code&&Boolean(h.INCLUDE&&h.LIB),d=n;break}}}}
const f=h.WindowsSdkDir||t.join(o,"Windows Kits/10"),g=h.WindowsSDKVersion?.replace(/[\\/]+$/,"")
;for(const r of g?[g]:(await e.readdir(t.join(f,"Include")).catch(()=>[])).sort().reverse())if(await c(t.join(f,"Include",r,"um/Windows.h"))&&await c(t.join(f,"Include",r,"ucrt/stdio.h"))&&await c(t.join(f,"Lib",r,"um/x64/kernel32.lib"))&&await c(t.join(f,"Lib",r,"ucrt/x64/ucrt.lib"))&&await c(t.join(f,"bin",r,"x64/rc.exe"))){
w=!0,l=r;break}
const v=t.join(process.env.SystemRoot||"C:/Windows","System32/WindowsPowerShell/v1.0/powershell.exe"),b=a?await s(v,["-NoProfile","-NonInteractive","-Command","$ErrorActionPreference='Stop'; $roots=@('HKCU:\\Software\\Microsoft\\EdgeUpdate\\Clients','HKLM:\\Software\\Microsoft\\EdgeUpdate\\Clients','HKLM:\\Software\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients'); foreach($root in $roots){ if(Test-Path -LiteralPath $root){ Get-ChildItem -LiteralPath $root | ForEach-Object { $v=Get-ItemProperty -LiteralPath $_.PSPath; if($v.name -match 'WebView2' -and $v.pv -match '^\\d+\\.\\d+\\.\\d+\\.\\d+$' -and $v.pv -ne '0.0.0.0'){ $v.pv } } } }"],r,i):{
code:1};return 0===b.code&&b.output&&(u=b.output.split(/\r?\n/).find(e=>/^\d+\.\d+\.\d+\.\d+$/.test(e)),m=Boolean(u)),{
cpp:p,sdk:w,webview:m,msvcVersion:d,sdkVersion:l,webviewVersion:u,developerEnvironment:h}}
export async function inspectNative(a,o,{buildSystem:c=!1,expectedPlatform:d}={}){let p,w,m,h=!1
;"win32"===d&&(p="Windows x64",w="Windows x64 host required for MSVC/NSIS packaging.",
m="Windows / Tauri 2 requires Rust/Cargo, MSVC, Windows SDK and WebView2.",h=process.platform===d&&"x64"===process.arch)
;const f=await l(a,c,m);if(!f.enabled)return{...f,ready:!1,preparable:!1};if(!h)return{enabled:!0,ready:!1,
preparable:!1,verificationStatus:"unavailable",requirements:[{id:"build-host",action:"unavailable",values:{host:p}}],
hints:[w]};const g=await i(a,o),v=[...g.hints],b=[],y=(e,t,r,i,a={})=>{t||(v.push(r),b.push({id:e,action:i,message:r,
values:a}))},T=t.join(a,".project-config/managed/web-app-tauri");let x;try{
x=JSON.parse(await e.readFile(t.join(T,"cli-package.json"),"utf8"))}catch(e){return{enabled:!1,ready:!1,preparable:!1,
hints:["Apply current Tauri resources: "+e.message],requirements:[{id:"runner-runtime-tool",action:"selection",
diagnostic:e.message,values:{runtime:"Tauri 2"}}]}}const j=await n("rustup"),S=await n("rustc"),C=await n("cargo")
;let k,P,I=[]
;"win32"===d&&(P=await windowsTools(a,o),y("msvc",P.cpp,"Install Microsoft C++ Build Tools with Desktop development with C++ (x64/x86 MSVC). Administrator/installer consent may be required; do not elevate from this menu.","external"),
y("sdk",P.sdk,"Install Windows 10/11 SDK with x64 headers, libraries and resource compiler in Visual Studio Installer. Finish any requested restart, then retry Prepare.","external"),
y("webview2",P.webview,"Install Microsoft Edge WebView2 Evergreen Runtime for this user or machine. Installer consent/privileges may be required; finish installation/restart and retry.","external"))
;const E={target:targetTriple,minimum:x.runnerTauri.minimumRust}
;y("rust",S&&C,"Install Rust/Cargo (rustup) for "+targetTriple+"; finish the installer, open a fresh terminal and retry Prepare. Compatible installations are reused.","external",E)
;let R,N,L,V=!1;if(S&&C){let t=await s(S,["--version","--verbose"],a,o),r=await s(C,["--version"],a,o)
;const i=t.output.match(/rustc (\d+\.\d+\.\d+)/)?.[1]||"0.0.0",n=r.output.match(/cargo (\d+\.\d+\.\d+)/)?.[1]||"0.0.0"
;if(!j||0===t.code&&0===r.code&&t.output.match(/host: ([^\s]+)/)?.[1]===targetTriple&&u(i,x.runnerTauri.minimumRust)&&u(n,x.runnerTauri.minimumRust)||(k="stable-"+targetTriple,
I=["+"+k],t=await s(S,[...I,"--version","--verbose"],a,o),r=await s(C,[...I,"--version"],a,o)),j&&!k){
const e=await s(j,["show","active-toolchain"],a,o);k=0===e.code?e.stdout.match(/^(\S+)/)?.[1]:void 0,
y("rust-toolchain",k,"Cannot identify the verified active Rust toolchain. Resolve rustup state and retry Prepare.","external",{
toolchain:"stable-"+targetTriple}),k&&(I=["+"+k])}R=t.output.match(/rustc (\d+\.\d+\.\d+)/)?.[1],
L=t.output.match(/host: ([^\s]+)/)?.[1],N=r.output.match(/cargo (\d+\.\d+\.\d+)/)?.[1],
y("rust-version",0===t.code&&0===r.code&&u(R,x.runnerTauri.minimumRust)&&u(N,x.runnerTauri.minimumRust),"Rust/Cargo must start and Rust must be >= "+x.runnerTauri.minimumRust+". Prepare "+targetTriple+", then retry.",j?"rustup-toolchain":"external",{
...E,toolchain:k||"stable-"+targetTriple
}),y("rust-host",L===targetTriple,"Prepare Rust host "+targetTriple+"; selected only for the child process.",j?"rustup-toolchain":"external",{
...E,toolchain:k||"stable-"+targetTriple})
;const l=await s(S,[...I,"--print","target-libdir","--target",targetTriple],a,o)
;V=0===l.code&&(await e.readdir(l.output).catch(()=>[])).some(e=>/^libstd.*\.rlib$/.test(e)),
y("rust-target",V,"Install the Rust standard library target: rustup target add "+targetTriple+".",j?"rustup-target":"external",{
target:targetTriple,toolchain:k||"stable-"+targetTriple})}const W=t.join(T,"cache/cli");let q,D;try{
if(await e.realpath(W)!==W)throw new Error("Tauri CLI must use the plain runtime-owned cache.")
;const i=JSON.parse(await e.readFile(t.join(W,"package.json"),"utf8")),n=JSON.parse(await e.readFile(t.join(W,"node_modules/@tauri-apps/cli/package.json"),"utf8")),l=g.cli?r(g.cli)("semver"):null
;if(JSON.stringify(i)===JSON.stringify(x)&&l&&l.satisfies(n.version,x.devDependencies["@tauri-apps/cli"])){
q=t.join(W,"node_modules/@tauri-apps/cli/tauri.js")
;const[e,r,i]=await Promise.all([s(process.execPath,[q,"--version"],a,o),s(process.execPath,[q,"build","--help"],a,o),s(process.execPath,[q,"dev","--help"],a,o)])
;0===e.code&&e.stdout.trim()==="tauri-cli "+n.version&&0===r.code&&0===i.code&&r.stdout.includes("--bundles")&&r.stdout.includes("--no-sign")&&i.stdout.includes("--no-watch")||(q=void 0)
}}catch{o.throwIfAborted()}
return y("tauri-cli",q,"Prepare the project-local Tauri 2 CLI dependencies. Application package settings and lockfiles are preserved.","npm-cli",{
folder:W,version:x.devDependencies["@tauri-apps/cli"]
}),D=c&&"win32"===d?await(await(import("./nsis.mjs"))).inspectNsis(a,o):void 0,
D&&y("nsis",D.ready,D.hint||"Prepare verified NSIS tools.","nsis"),{enabled:!0,ready:g.ready&&0===b.length,
preparable:Boolean(!g.ready&&g.preparable||b.some(e=>"external"!==e.action)),hints:v,requirements:b,web:g,recipe:x,
cliRoot:W,cli:q,rustup:j,rustc:S,cargo:C,rustToolchain:k,nsis:D,packaging:c,platform:process.platform,
targetTriple:targetTriple,expectedPlatform:d,developerEnvironment:P.developerEnvironment,versions:{rust:R,cargo:N,
host:L,msvc:P.msvcVersion,sdk:P.sdkVersion,webview2:P.webviewVersion,tauriCli:x.devDependencies["@tauri-apps/cli"]}}}
export async function prepareFrontend(r,i,o,n,s){const l=new Map;for(const i of["package.json","package-lock.json"]){
const a=t.join(r,i),o=await e.lstat(a).catch(e=>{if("ENOENT"!==e.code)throw e})
;if(o&&(!o.isFile()||o.isSymbolicLink()))throw new Error("Native preparation requires plain project dependency files: "+i)
;l.set(a,o?await e.readFile(a):null)}try{await a(r,i,o,n,s)}catch(t){for(const[r,i]of l){
const a=await e.lstat(r).catch(e=>{if("ENOENT"!==e.code)throw e})
;if(a&&(!a.isFile()||a.isSymbolicLink()))throw new Error("Restore dependency files before retrying native preparation; unexpected indirection: "+r,{
cause:t});const o=a?await e.readFile(r):null
;if(!(null===i?null===o:null!==o&&i.equals(o))&&(null===i?await e.unlink(r):await e.writeFile(r,i),
i&&!i.equals(await e.readFile(r))))throw new Error("Dependency restoration failed; restore original declarations/lock before retrying.",{
cause:t})}throw t}}export async function prepareNative(r,i,a,n,l){if(i.ready)return i
;if(!l)throw new Error("Installation is disabled by allowDependencyInstall. Prepare the listed tools yourself or enable permitted dependency installation in local settings.")
;const c=(i.requirements||[]).filter(e=>"external"===e.action)
;if(c.length)throw new Error("External installation/user action required:\n"+c.map(e=>e.message).join("\n"))
;if(!i.enabled||"unavailable"===i.verificationStatus)throw new Error(i.hints.join("\n"))
;i.web.ready||await prepareFrontend(r,i.web,a,n,l);const u=new Set
;for(const c of i.requirements||[])if(!u.has(c.action))if(u.add(c.action),"rustup-toolchain"===c.action){
if(n("Preparing Rust","Updating the existing user-owned Rust toolchain; registry/network access is required. Ctrl+C cancels."),
0!==(await s(i.rustup,["toolchain","install",i.rustToolchain,"--profile","minimal"],r,a,{quiet:!1
})).code)throw new Error("Rust update failed. Resolve access/permissions or restart requirements, then retry Prepare.")
}else if("rustup-target"===c.action){if(n("Preparing Rust target","Installing "+targetTriple+"; Ctrl+C cancels."),
0!==(await s(i.rustup,["target","add",targetTriple,...i.rustToolchain?["--toolchain",i.rustToolchain]:[]],r,a,{quiet:!1
})).code)throw new Error("Rust target preparation failed. Check rustup output and retry.")
}else if("npm-cli"===c.action){
if(n("Preparing Tauri CLI","Installing declared Tauri 2 CLI in the runtime-owned cache; project lockfiles stay intact. Ctrl+C cancels."),
await e.mkdir(i.cliRoot,{recursive:!0
}),await e.realpath(i.cliRoot)!==i.cliRoot)throw new Error("Tauri dependency cache must be a plain checkout directory.")
;if(await e.writeFile(t.join(i.cliRoot,"package.json"),JSON.stringify(i.recipe,null,2)+"\n"),
0!==await o(i.web.cli,["install","--include=dev","--include=optional","--no-audit","--no-fund"],i.cliRoot,a))throw new Error("Tauri CLI installation failed; check network/permissions and retry Prepare.")
}else"nsis"===c.action&&await(await(import("./nsis.mjs"))).prepareNsis(r,a,n,l);const d=await inspectNative(r,a,{
buildSystem:i.packaging,expectedPlatform:i.expectedPlatform})
;if(!d.ready)throw new Error("Preparation is incomplete: "+d.hints.join("\n"))
;return n("Tauri desktop environment ready","Reverified "+targetTriple+"; continuing the selected action."),d}
