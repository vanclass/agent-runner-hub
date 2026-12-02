import e from"node:fs/promises";import t from"node:path";import{createHash as i,randomUUID as n}from"node:crypto"
;import{spawn as r,spawnSync as o}from"node:child_process";import{createRequire as s}from"node:module"
;import{pathToFileURL as a}from"node:url"
;import{withBuildOwnership as c,buildEnvironment as p,buildWriter as d}from"./ownership.mjs"
;import{foundation as l,generatedMetadataDirectories as u,ASTRO as f,VITE as h}from"./foundation.mjs"
;const w=e=>i("sha256").update(e).digest("hex");export async function treeHash(n,r=()=>!1,o=new Set){const s=i("sha256")
;return await async function i(n,o,a){const c=await e.realpath(n)
;if(a.has(c))throw new Error("Cyclic filesystem input: "+n);const p=new Set([...a,c])
;for(const a of(await e.readdir(n)).sort()){const c=o?o+"/"+a:a;if(r(c))continue;const d=t.join(n,a),l=await e.stat(d)
;if(l.isDirectory())await i(d,c,p);else{if(!l.isFile())throw new Error("Unsupported build input: "+d);{
const t=await e.readFile(d);s.update(JSON.stringify([c,t.length])),s.update(t)}}}}(n,"",o),s.digest("hex")}
export async function npmEntry(){const i=[t.dirname(process.execPath),...(process.env.PATH||"").split(t.delimiter)]
;for(const n of i)for(const i of[t.join(n,"node_modules/npm/bin/npm-cli.js"),t.join(n,"npm"),t.join(n,"npm.cmd")])try{
const r=await e.realpath(i);if(r.endsWith("npm-cli.js"))return r;if(i.endsWith("npm.cmd")){
const i=t.join(n,"node_modules/npm/bin/npm-cli.js");return await e.access(i),i}}catch{}
throw new Error("npm was not found beside Node or on PATH. Install Node.js with npm and retry.")}
export function npm(e,i,n,s,a=!1){s.throwIfAborted()
;const c=p(n),l=i.indexOf("--outDir"),u=c.RUNNER_WEB_APP_BUILD_LEASE&&l>=0&&i[l+1]?{...c,
RUNNER_WEB_APP_BUILD_OUTPUT:t.resolve(n,i[l+1])}:c;return new Promise((t,c)=>{
const p=d(n),l=r(process.execPath,[e,...i],{cwd:n,stdio:a?"ignore":["ignore","inherit","inherit"],env:u,
detached:"win32"!==process.platform,windowsHide:!0}),f=()=>{
if(null===l.exitCode&&l.pid)if("win32"===process.platform)o("taskkill.exe",["/PID",String(l.pid),"/T","/F"],{
stdio:"ignore",windowsHide:!0});else try{process.kill(-l.pid,"SIGTERM")}catch(e){"ESRCH"!==e.code&&c(e)}}
;s.addEventListener("abort",f,{once:!0}),l.once("error",e=>{p(),c(e)}),l.once("close",e=>{p(),
s.removeEventListener("abort",f),s.aborted?c(s.reason):t(e)})})}function m(e,i){const n=t.relative(e,i)
;return""!==n&&!n.startsWith(".."+t.sep)&&".."!==n&&!t.isAbsolute(n)}function g(e,t){if(!e)return!0
;if(e.includes("!"+t))return!1;const i=e.filter(e=>!e.startsWith("!"));return 0===i.length||i.includes(t)}
async function b(i,n,r){if(!n)return!0;const o=r.slice(r.lastIndexOf("node_modules/")+13)
;for(const[s,a]of Object.entries(n)){
if(!(a.dependencies?.[o]||a.optionalDependencies?.[o]||""===s&&a.devDependencies?.[o]))continue;let c=s;for(;;){
const a=t.posix.join(c,"node_modules",o);if(n[a]){
if(a===r&&await e.access(t.join(i,s,"package.json")).then(()=>!0,()=>!1))return!0;break}if(!c)break
;const p=t.posix.dirname(c);c="."===p?"":p}}return!1}export async function lockMatches(i,n){let r;try{
r=JSON.parse(await e.readFile(t.join(i,"package-lock.json"),"utf8"))}catch(e){if("ENOENT"===e.code)return!0;throw e}
const o="linux"===process.platform?process.report.getReport().header.glibcVersionRuntime?"glibc":"musl":void 0,s=r.packages?Object.entries(r.packages).filter(([e])=>e.startsWith("node_modules/")):Object.entries(r.dependencies||{}).map(([e,t])=>["node_modules/"+e,t])
;if(r.packages){const e=r.packages[""];if(!e)return!1
;for(const t of["dependencies","devDependencies","optionalDependencies"]){
const i=e=>JSON.stringify(Object.entries(e||{}).sort(([e],[t])=>e.localeCompare(t)));if(i(e[t])!==i(n[t]))return!1}}
for(const[n,a]of s){if(!g(a.os,process.platform)||!g(a.cpu,process.arch)||o&&!g(a.libc,o))continue
;const s=t.resolve(i,n);if(!m(i,s))throw new Error("Lockfile dependency path escapes this checkout.");let c;try{
c=JSON.parse(await e.readFile(t.join(s,"package.json"),"utf8"))}catch(e){
if("ENOENT"===e.code&&a.optional&&!await b(i,r.packages,n))continue;return!1}
if(!a.link&&a.version&&c.version!==a.version)return!1}return!0}export async function configuration(i,n){n||=await l(i,{
requireApplied:!0})
;const r=s(t.join(i,"package.json")).resolve("vite"),o=t.join(i,"node_modules","vite"),c=await e.realpath(o)
;if(!r.startsWith(c+t.sep))throw new Error("Vite must resolve from this checkout's installed dependencies.")
;const{resolveConfig:p}=await(import(a(r).href)),d=await p({root:i
},"build","production","production"),u=[d.root,d.envDir,d.publicDir].filter(Boolean).map(e=>t.resolve(e)),f=t.resolve(d.root,d.build.outDir),h=t.relative(i,f).split(t.sep)[0]
;if(!m(i,f)||["node_modules",".runner",".project-config",".git","src","public","tests"].includes(h))throw new Error("Vite build.outDir must be a dedicated directory inside this checkout.")
;if(u.some(e=>e===f||m(f,e)))throw new Error("Vite build.outDir cannot contain the application root, publicDir or envDir.")
;const w=await e.realpath(f).catch(e=>{if("ENOENT"===e.code)return f;throw e});let g=t.dirname(f)
;for(;g!==i&&!await e.access(g).then(()=>!0,()=>!1);)g=t.dirname(g)
;if(w!==f||await e.realpath(g)!==g)throw new Error("Vite build.outDir must use a plain checkout directory without filesystem indirection.")
;for(const e of[d.root,d.envDir,d.publicDir].filter(Boolean))if(t.resolve(e)!==i&&!m(i,t.resolve(e)))throw new Error("Vite root, envDir and publicDir must be inside this checkout.")
;if(!d.build.write||d.build.lib||d.build.ssr||d.build.watch)throw new Error("This launcher requires a finite Vite browser build with HTML output.")
;const b=t.join(i,"test-results"),v=!u.some(e=>e===b||m(b,e));return{output:f,base:d.base.startsWith("/")?d.base:"/",
excludeTestResults:v}}export async function inputs(e,i,n,r=h){
const s=t.relative(e,i).split(t.sep).join("/"),a=u(r),c=await treeHash(e,e=>{const t=e.split("/")[0]
;return[".git","node_modules",...a].includes(t)||"test-results"===t&&n||e===s||e.startsWith(s+"/")||".project-config/managed/web-app-launch/cache"===e||e.startsWith(".project-config/managed/web-app-launch/cache/")||".project-config/managed/web-app-tauri/cache"===e||e.startsWith(".project-config/managed/web-app-tauri/cache/")||".project-config/managed/web-app-electron/cache"===e||e.startsWith(".project-config/managed/web-app-electron/cache/")||".project-config/managed/web-app-electron/node_modules"===e||e.startsWith(".project-config/managed/web-app-electron/node_modules/")||".project-config/managed/web-app-launch/settings.json"===e||"src-tauri/target"===e||e.startsWith("src-tauri/target/")||"src-tauri/gen"===e||e.startsWith("src-tauri/gen/")||".project-config/tools/buildweave/output/activity"===e||e.startsWith(".project-config/tools/buildweave/output/activity/")||".project-config/tools/web_app_build_system"===e||e.startsWith(".project-config/tools/web_app_build_system/")||["build.cmd","build.sh","build.command"].includes(e)
}),p=await treeHash(t.join(e,"node_modules"),e=>[".vite",".vite-temp",".cache",".vite-web-app-testing",...a].includes(e.split("/")[0])),d=o("git",["-C",e,"rev-parse","--verify","HEAD"],{
encoding:"utf8",windowsHide:!0});return w(JSON.stringify({schema:1,root:e,source:c,dependencies:p,node:process.version,
platform:process.platform,environment:Object.entries(process.env).sort(([e],[t])=>e.localeCompare(t)),
head:0===d.status?d.stdout.trim():null}))}export async function verifiedOutput(i,n=h){
const r=await e.readFile(t.join(i,"index.html"))
;if(!r.length)throw new Error("The build did not produce a nonempty index.html.")
;if(n===f&&!["html","head","body"].every(e=>new RegExp("<"+e+"(?:\\s|>)","i").test(r.toString("utf8"))))throw new Error("Astro static output must contain a complete HTML document; JavaScript assets are optional.")
;return treeHash(i)}export async function currentBuild(i,r,o,a){return c(i,r,o,a,async()=>{let c;try{
a("Checking dependencies","Check Node/npm, dependency declarations and lockfile, then retry.")
;const p=await npmEntry(),d=JSON.parse(await e.readFile(t.join(i,"package.json"),"utf8")),u=await l(i,{requireApplied:!0
}),h=s(p)("semver"),w=u===f?">=22.12.0":"^20.19.0 || >=22.12.0"
;if(!h.satisfies(process.version,w)||u===f&&Number(process.versions.node.split(".")[0])%2||d.engines?.node&&!h.satisfies(process.version,d.engines.node))throw new Error("The current Node version does not satisfy this project. Install a compatible Node.js version.")
;if(u===f){const i=JSON.parse(await e.readFile(t.resolve(t.dirname(p),"../package.json"),"utf8"))
;if(!h.satisfies(i.version,">=9.6.5"))throw new Error("Astro requires npm 9.6.5+. Install compatible npm and retry.")}
if(!d.scripts?.build)throw new Error("package.json must define the canonical build script.")
;if(0!==await npm(p,["ls","--all","--include=dev"],i,o,!0)||!await lockMatches(i,d)){
a("Installing dependencies","Check dependency declarations, lockfile and registry access, then retry.")
;const n=await e.access(t.join(i,"package-lock.json")).then(()=>!0,()=>!1)
;if(0!==await npm(p,[n?"ci":"install","--include=dev","--include=optional","--no-audit","--no-fund"],i,o))throw new Error("npm dependency installation failed.")
;if(0!==await npm(p,["ls","--all","--include=dev"],i,o,!0)||!await lockMatches(i,d))throw new Error("Installed dependencies are missing or incompatible with the project declarations.")
}a("Checking build inputs","Check the selected Foundation configuration and readable project inputs, then retry.")
;const{output:m,base:g,excludeTestResults:b}=await configuration(i,u),v=await inputs(i,m,b,u),j=t.join(r,"builds")
;await e.mkdir(j,{recursive:!0});const y=t.join(j,v+".json");let k,E;try{k=JSON.parse(await e.readFile(y,"utf8"))
}catch{}try{E=await verifiedOutput(m,u)}catch{}
const x=1===k?.schema&&k.root===i&&k.inputs===v&&k.output===m&&k.integrity===E&&Boolean(E);if(!x){if(await e.rm(y,{
force:!0}),a("Building application","Fix the npm/TypeScript/Foundation error shown above, then reopen the launcher."),
await e.rm(t.join(m,"index.html"),{force:!0
}),0!==await npm(p,["run","build"],i,o))throw new Error("npm run build failed.")
;if(a("Verifying build","Check build outputs and avoid editing inputs during compilation, then retry."),
E=await verifiedOutput(m,u),
await inputs(i,m,b,u)!==v)throw new Error("Build inputs changed during compilation. Retry with stable inputs.")}
if(o.throwIfAborted(),c=t.join(r,"previews",n()),await e.mkdir(c,{recursive:!0}),await e.cp(m,t.join(c,"app"),{
recursive:!0,dereference:!0
}),await verifiedOutput(t.join(c,"app"),u)!==E||await inputs(i,m,b,u)!==v)throw await e.rm(y,{force:!0}),
new Error("Inputs or output changed while the preview snapshot was being verified. Retry.");if(!x){
const t=y+"."+n()+".tmp";try{await e.writeFile(t,JSON.stringify({schema:1,root:i,inputs:v,output:m,integrity:E})+"\n",{
flag:"wx"}),await e.rename(t,y)}finally{await e.rm(t,{force:!0})}}
return console.log("[Web App] "+(x?"Reusing verified current build.":"Current build verified.")),{snapshot:c,base:g,
foundation:u}}catch(t){throw c&&await e.rm(c,{recursive:!0,force:!0}),t}})}
