import e from"node:fs/promises";import t from"node:path";import{createRequire as r}from"node:module"
;import{inspectEnvironment as i,prepareEnvironment as a}from"../environment.mjs";import{npm as o}from"../project.mjs"
;import{executable as n,command as s}from"./process.mjs";import{runtimeSelection as l}from"../runtime-selection.mjs"
;export const targetTriple="win32"===process.platform?"x86_64-pc-windows-msvc":void 0
;const c=t=>e.stat(t).then(e=>e.isFile(),()=>!1);function u(e,t){
if(!/^\d+\.\d+\.\d+$/.test(e||"")||!/^\d+\.\d+\.\d+$/.test(t||""))return!1
;const r=e.split(".").map(Number),i=t.split(".").map(Number);for(let e=0;e<3;e++)if(r[e]!==i[e])return r[e]>i[e]
;return!0}export async function windowsTools(r,i,{inspectWebview:a=!0}={}){
const o=process.env["ProgramFiles(x86)"]||process.env.ProgramFiles;if(!o)return{cpp:!1,sdk:!1}
;const n=t.join(o,"Microsoft Visual Studio/Installer/vswhere.exe");let l,u,d=!1,p=!1,w={};if(await c(n)){
const a=await s(n,["-latest","-products","*","-requires","Microsoft.VisualStudio.Component.VC.Tools.x86.x64","-property","installationPath"],r,i)
;if(0===a.code&&a.output){const o=t.join(a.output,"VC/Tools/MSVC")
;for(const n of(await e.readdir(o).catch(()=>[])).sort().reverse()){const e=t.join(o,n,"bin/Hostx64/x64")
;if(await c(t.join(e,"cl.exe"))&&await c(t.join(e,"link.exe"))){const e=t.join(a.output,"Common7/Tools/VsDevCmd.bat")
;if(/["%!^\r\n]/.test(e))break
;const o=t.join(process.env.SystemRoot,"System32/cmd.exe"),l='""'+e+'" -no_logo -arch=x64 -host_arch=x64 >nul && set PATH && set INCLUDE && set LIB && set WindowsSdkDir && set WindowsSDKVersion"',c=await s(o,["/u","/d","/s","/c",l],r,i,{
windowsVerbatimArguments:!0,outputEncoding:"utf16le"
}),p=new Map(["PATH","INCLUDE","LIB","LIBPATH","WindowsSdkDir","WindowsSDKVersion"].map(e=>[e.toLowerCase(),e]))
;for(const e of c.output.split(/\r?\n/)){const t=e.indexOf("="),r=p.get(e.slice(0,t).toLowerCase())
;r&&(w[r]=e.slice(t+1))}d=0===c.code&&Boolean(w.INCLUDE&&w.LIB),u=n;break}}}}
const m=w.WindowsSdkDir||t.join(o,"Windows Kits/10"),h=w.WindowsSDKVersion?.replace(/[\\/]+$/,"")
;for(const r of h?[h]:(await e.readdir(t.join(m,"Include")).catch(()=>[])).sort().reverse())if(await c(t.join(m,"Include",r,"um/Windows.h"))&&await c(t.join(m,"Include",r,"ucrt/stdio.h"))&&await c(t.join(m,"Lib",r,"um/x64/kernel32.lib"))&&await c(t.join(m,"Lib",r,"ucrt/x64/ucrt.lib"))&&await c(t.join(m,"bin",r,"x64/rc.exe"))){
p=!0,l=r;break}let f,g=!1
;const v=t.join(process.env.SystemRoot||"C:/Windows","System32/WindowsPowerShell/v1.0/powershell.exe"),b=a?await s(v,["-NoProfile","-NonInteractive","-Command","$ErrorActionPreference='Stop'; $roots=@('HKCU:\\Software\\Microsoft\\EdgeUpdate\\Clients','HKLM:\\Software\\Microsoft\\EdgeUpdate\\Clients','HKLM:\\Software\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients'); foreach($root in $roots){ if(Test-Path -LiteralPath $root){ Get-ChildItem -LiteralPath $root | ForEach-Object { $v=Get-ItemProperty -LiteralPath $_.PSPath; if($v.name -match 'WebView2' -and $v.pv -match '^\\d+\\.\\d+\\.\\d+\\.\\d+$' -and $v.pv -ne '0.0.0.0'){ $v.pv } } } }"],r,i):{
code:1};return 0===b.code&&b.output&&(f=b.output.split(/\r?\n/).find(e=>/^\d+\.\d+\.\d+\.\d+$/.test(e)),g=Boolean(f)),{
cpp:d,sdk:p,msvcVersion:u,sdkVersion:l,developerEnvironment:w,webview:g,webviewVersion:f}}
export async function inspectNative(a,o,{expectedPlatform:c}){let d,p,w,m=!1;"win32"===c&&(d="Windows x64",
p="Windows x64 host required for MSVC/NSIS packaging.",
w="Windows / Tauri 2 requires Rust/Cargo, MSVC, Windows SDK and WebView2.",m=process.platform===c&&"x64"===process.arch)
;const h=await l(a,"Tauri2","Tauri 2",w);if(!h.enabled)return{...h,ready:!1,preparable:!1};if(!m)return{enabled:!0,
ready:!1,preparable:!1,verificationStatus:"unavailable",requirements:[{id:"build-host",action:"unavailable",values:{
host:d}}],hints:[p]};const f=await i(a,o),g=[...f.hints],v=[],b=(e,t,r,i,a={})=>{t||(g.push(r),v.push({id:e,action:i,
message:r,values:a}))},y=t.join(a,".project-config/managed/web-app-tauri");let T;try{
T=JSON.parse(await e.readFile(t.join(y,"cli-package.json"),"utf8"))}catch(e){return{enabled:!1,ready:!1,preparable:!1,
hints:["Apply current Tauri resources: "+e.message],requirements:[{id:"runner-runtime",action:"selection",
diagnostic:e.message,values:{runtime:"Tauri 2"}}]}}const x=await n("rustup"),j=await n("rustc"),C=await n("cargo")
;let S,k,P=[]
;"win32"===c&&(k=await windowsTools(a,o),b("msvc",k.cpp,"Install Microsoft C++ Build Tools with Desktop development with C++ (x64/x86 MSVC). Administrator/installer consent may be required; do not elevate from this menu.","external"),
b("sdk",k.sdk,"Install Windows 10/11 SDK with x64 headers, libraries and resource compiler in Visual Studio Installer. Finish any requested restart, then retry Prepare.","external"),
b("webview2",k.webview,"Install Microsoft Edge WebView2 Evergreen Runtime for this user or machine. Installer consent/privileges may be required; finish installation/restart and retry.","external"))
;const I={target:targetTriple,minimum:T.runnerTauri.minimumRust}
;b("rust",j&&C,"Install Rust/Cargo (rustup) for "+targetTriple+"; finish the installer, open a fresh terminal and retry Prepare. Compatible installations are reused.","external",I)
;let E,R,N,L=!1;if(j&&C){let t=await s(j,["--version","--verbose"],a,o),r=await s(C,["--version"],a,o)
;const i=t.output.match(/rustc (\d+\.\d+\.\d+)/)?.[1]||"0.0.0",n=r.output.match(/cargo (\d+\.\d+\.\d+)/)?.[1]||"0.0.0"
;if(!x||0===t.code&&0===r.code&&t.output.match(/host: ([^\s]+)/)?.[1]===targetTriple&&u(i,T.runnerTauri.minimumRust)&&u(n,T.runnerTauri.minimumRust)||(S="stable-"+targetTriple,
P=["+"+S],t=await s(j,[...P,"--version","--verbose"],a,o),r=await s(C,[...P,"--version"],a,o)),x&&!S){
const e=await s(x,["show","active-toolchain"],a,o);S=0===e.code?e.stdout.match(/^(\S+)/)?.[1]:void 0,
b("rust-toolchain",S,"Cannot identify the verified active Rust toolchain. Resolve rustup state and retry Prepare.","external",{
toolchain:"stable-"+targetTriple}),S&&(P=["+"+S])}E=t.output.match(/rustc (\d+\.\d+\.\d+)/)?.[1],
N=t.output.match(/host: ([^\s]+)/)?.[1],R=r.output.match(/cargo (\d+\.\d+\.\d+)/)?.[1],
b("rust-version",0===t.code&&0===r.code&&u(E,T.runnerTauri.minimumRust)&&u(R,T.runnerTauri.minimumRust),"Rust/Cargo must start and Rust must be >= "+T.runnerTauri.minimumRust+". Prepare "+targetTriple+", then retry.",x?"rustup-toolchain":"external",{
...I,toolchain:S||"stable-"+targetTriple
}),b("rust-host",N===targetTriple,"Prepare Rust host "+targetTriple+"; selected only for the child process.",x?"rustup-toolchain":"external",{
...I,toolchain:S||"stable-"+targetTriple})
;const l=await s(j,[...P,"--print","target-libdir","--target",targetTriple],a,o)
;L=0===l.code&&(await e.readdir(l.output).catch(()=>[])).some(e=>/^libstd.*\.rlib$/.test(e)),
b("rust-target",L,"Install the Rust standard library target: rustup target add "+targetTriple+".",x?"rustup-target":"external",{
target:targetTriple,toolchain:S||"stable-"+targetTriple})}const V=t.join(y,"cache/cli");let W;try{
if(await e.realpath(V)!==V)throw new Error("Tauri CLI must use the plain runtime-owned cache.")
;const i=JSON.parse(await e.readFile(t.join(V,"package.json"),"utf8")),n=JSON.parse(await e.readFile(t.join(V,"node_modules/@tauri-apps/cli/package.json"),"utf8")),l=f.cli?r(f.cli)("semver"):null
;if(JSON.stringify(i)===JSON.stringify(T)&&l&&l.satisfies(n.version,T.devDependencies["@tauri-apps/cli"])){
W=t.join(V,"node_modules/@tauri-apps/cli/tauri.js")
;const[e,r,i]=await Promise.all([s(process.execPath,[W,"--version"],a,o),s(process.execPath,[W,"build","--help"],a,o),s(process.execPath,[W,"dev","--help"],a,o)])
;0===e.code&&e.stdout.trim()==="tauri-cli "+n.version&&0===r.code&&0===i.code&&r.stdout.includes("--bundles")&&r.stdout.includes("--no-sign")&&i.stdout.includes("--no-watch")||(W=void 0)
}}catch{o.throwIfAborted()}
b("tauri-cli",W,"Prepare the project-local Tauri 2 CLI dependencies. Application package settings and lockfiles are preserved.","npm-cli",{
folder:V,version:T.devDependencies["@tauri-apps/cli"]})
;const q="win32"===c?await(await(import("./nsis.mjs"))).inspectNsis(a,o):void 0
;return q&&b("nsis",q.ready,q.hint||"Prepare verified NSIS tools.","nsis"),{enabled:!0,ready:f.ready&&0===v.length,
preparable:Boolean(!f.ready&&f.preparable||v.some(e=>"external"!==e.action)),hints:g,requirements:v,web:f,recipe:T,
cliRoot:V,cli:W,rustup:x,rustc:j,cargo:C,rustToolchain:S,nsis:q,platform:process.platform,targetTriple:targetTriple,
expectedPlatform:c,developerEnvironment:k.developerEnvironment,versions:{rust:E,cargo:R,host:N,msvc:k.msvcVersion,
sdk:k.sdkVersion,webview2:k.webviewVersion,tauriCli:T.devDependencies["@tauri-apps/cli"]}}}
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
expectedPlatform:i.expectedPlatform});if(!d.ready)throw new Error("Preparation is incomplete: "+d.hints.join("\n"))
;return n("Tauri desktop environment ready","Reverified "+targetTriple+"; continuing the selected action."),d}
