import e from"node:fs/promises";import t from"node:path";import{createHash as o}from"node:crypto"
;import{spawn as i,spawnSync as r}from"node:child_process";import{createRequire as n}from"node:module"
;import{pathToFileURL as s}from"node:url";import{buildEnvironment as c,buildWriter as a}from"./ownership.mjs"
;import{foundation as d}from"./foundation.mjs"
;export const buildTool=".project-config/tools/buildweave/modules/web_app_build_system"
;export async function treeHash(i,r=()=>!1,n=new Set){const s=o("sha256");return await async function o(i,n,c){
const a=await e.realpath(i);if(c.has(a))throw new Error("Cyclic filesystem input: "+i);const d=new Set([...c,a])
;for(const c of(await e.readdir(i)).sort()){const a=n?n+"/"+c:c;if(r(a))continue;const l=t.join(i,c),p=await e.stat(l)
;if(p.isDirectory())await o(l,a,d);else{if(!p.isFile())throw new Error("Unsupported build input: "+l);{
const t=await e.readFile(l);s.update(JSON.stringify([a,t.length])),s.update(t)}}}}(i,"",n),s.digest("hex")}
export async function npmEntry(){const o=[t.dirname(process.execPath),...(process.env.PATH||"").split(t.delimiter)]
;for(const i of o)for(const o of[t.join(i,"node_modules/npm/bin/npm-cli.js"),t.join(i,"npm"),t.join(i,"npm.cmd")])try{
const r=await e.realpath(o);if(r.endsWith("npm-cli.js"))return r;if(o.endsWith("npm.cmd")){
const o=t.join(i,"node_modules/npm/bin/npm-cli.js");return await e.access(o),o}}catch{}
throw new Error("npm was not found beside Node or on PATH. Install Node.js with npm and retry.")}
export function npm(e,o,n,s,d=!1){s.throwIfAborted()
;const l=c(n),p=o.indexOf("--outDir"),u=l.RUNNER_WEB_APP_BUILD_LEASE&&p>=0&&o[p+1]?{...l,
RUNNER_WEB_APP_BUILD_OUTPUT:t.resolve(n,o[p+1])}:l;return new Promise((t,c)=>{
const l=a(n),p=i(process.execPath,[e,...o],{cwd:n,stdio:d?"ignore":["ignore","inherit","inherit"],env:u,
detached:"win32"!==process.platform,windowsHide:!0}),f=()=>{
if(null===p.exitCode&&p.pid)if("win32"===process.platform)r("taskkill.exe",["/PID",String(p.pid),"/T","/F"],{
stdio:"ignore",windowsHide:!0});else try{process.kill(-p.pid,"SIGTERM")}catch(e){"ESRCH"!==e.code&&c(e)}}
;s.addEventListener("abort",f,{once:!0}),p.once("error",e=>{l(),c(e)}),p.once("close",e=>{l(),
s.removeEventListener("abort",f),s.aborted?c(s.reason):t(e)})})}function l(e,o){const i=t.relative(e,o)
;return""!==i&&!i.startsWith(".."+t.sep)&&".."!==i&&!t.isAbsolute(i)}function p(e,t){if(!e)return!0
;if(e.includes("!"+t))return!1;const o=e.filter(e=>!e.startsWith("!"));return 0===o.length||o.includes(t)}
async function u(o,i,r){if(!i)return!0;const n=r.slice(r.lastIndexOf("node_modules/")+13)
;for(const[s,c]of Object.entries(i)){
if(!(c.dependencies?.[n]||c.optionalDependencies?.[n]||""===s&&c.devDependencies?.[n]))continue;let a=s;for(;;){
const c=t.posix.join(a,"node_modules",n);if(i[c]){
if(c===r&&await e.access(t.join(o,s,"package.json")).then(()=>!0,()=>!1))return!0;break}if(!a)break
;const d=t.posix.dirname(a);a="."===d?"":d}}return!1}export async function lockMatches(o,i){let r;try{
r=JSON.parse(await e.readFile(t.join(o,"package-lock.json"),"utf8"))}catch(e){if("ENOENT"===e.code)return!0;throw e}
const n="linux"===process.platform?process.report.getReport().header.glibcVersionRuntime?"glibc":"musl":void 0,s=r.packages?Object.entries(r.packages).filter(([e])=>e.startsWith("node_modules/")):Object.entries(r.dependencies||{}).map(([e,t])=>["node_modules/"+e,t])
;if(r.packages){const e=r.packages[""];if(!e)return!1
;for(const t of["dependencies","devDependencies","optionalDependencies"]){
const o=e=>JSON.stringify(Object.entries(e||{}).sort(([e],[t])=>e.localeCompare(t)));if(o(e[t])!==o(i[t]))return!1}}
for(const[i,c]of s){if(!p(c.os,process.platform)||!p(c.cpu,process.arch)||n&&!p(c.libc,n))continue
;const s=t.resolve(o,i);if(!l(o,s))throw new Error("Lockfile dependency path escapes this checkout.");let a;try{
a=JSON.parse(await e.readFile(t.join(s,"package.json"),"utf8"))}catch(e){
if("ENOENT"===e.code&&c.optional&&!await u(o,r.packages,i))continue;return!1}
if(!c.link&&c.version&&a.version!==c.version)return!1}return!0}export async function configuration(o,i){i||=await d(o,{
requireApplied:!0})
;const r=n(t.join(o,"package.json")).resolve("vite"),c=t.join(o,"node_modules","vite"),a=await e.realpath(c)
;if(!r.startsWith(a+t.sep))throw new Error("Vite must resolve from this checkout's installed dependencies.")
;const{resolveConfig:p}=await(import(s(r).href)),u=await p({root:o
},"build","production","production"),f=[u.root,u.envDir,u.publicDir].filter(Boolean).map(e=>t.resolve(e)),h=t.resolve(u.root,u.build.outDir),m=t.relative(o,h).split(t.sep)[0]
;if(!l(o,h)||["node_modules",".runner",".project-config",".git","src","public","tests"].includes(m))throw new Error("Vite build.outDir must be a dedicated directory inside this checkout.")
;if(f.some(e=>e===h||l(h,e)))throw new Error("Vite build.outDir cannot contain the application root, publicDir or envDir.")
;const w=await e.realpath(h).catch(e=>{if("ENOENT"===e.code)return h;throw e});let b=t.dirname(h)
;for(;b!==o&&!await e.access(b).then(()=>!0,()=>!1);)b=t.dirname(b)
;if(w!==h||await e.realpath(b)!==b)throw new Error("Vite build.outDir must use a plain checkout directory without filesystem indirection.")
;for(const e of[u.root,u.envDir,u.publicDir].filter(Boolean))if(t.resolve(e)!==o&&!l(o,t.resolve(e)))throw new Error("Vite root, envDir and publicDir must be inside this checkout.")
;if(!u.build.write||u.build.lib||u.build.ssr||u.build.watch)throw new Error("This launcher requires a finite Vite browser build with HTML output.")
;const v=t.join(o,"test-results"),j=!f.some(e=>e===v||l(v,e)),E=t.resolve(u.cacheDir)
;if(!l(o,E)||f.some(e=>E===e||l(E,e))||E===h||l(E,h))throw new Error("Vite cacheDir must be a dedicated generated directory inside the project for snapshot builds.")
;return{output:h,cache:E,base:u.base.startsWith("/")?u.base:"/",excludeTestResults:j,sourceDirectories:f}}
