import e from"node:fs/promises";import t from"node:path";import{createHash as o}from"node:crypto"
;import{command as i}from"./native/process.mjs";import{createRequire as r}from"node:module"
;import{pathToFileURL as n}from"node:url";import{buildEnvironment as s}from"./ownership.mjs"
;import{foundation as c}from"./foundation.mjs"
;export const buildTool=".project-config/tools/buildweave/modules/web_app_build_system"
;export async function treeHash(i,r=()=>!1,n=new Set){const s=o("sha256");return await async function o(i,n,c){
const a=await e.realpath(i);if(c.has(a))throw new Error("Cyclic filesystem input: "+i);const u=new Set([...c,a])
;for(const c of(await e.readdir(i)).sort()){const a=n?n+"/"+c:c;if(r(a))continue;const l=t.join(i,c),d=await e.stat(l)
;if(d.isDirectory())await o(l,a,u);else{if(!d.isFile())throw new Error("Unsupported build input: "+l);{
const t=await e.readFile(l);s.update(JSON.stringify([a,t.length])),s.update(t)}}}}(i,"",n),s.digest("hex")}
export async function npmEntry(){const o=[t.dirname(process.execPath),...(process.env.PATH||"").split(t.delimiter)]
;for(const i of o)for(const o of[t.join(i,"node_modules/npm/bin/npm-cli.js"),t.join(i,"npm"),t.join(i,"npm.cmd")])try{
const r=await e.realpath(o);if(r.endsWith("npm-cli.js"))return r;if(o.endsWith("npm.cmd")){
const o=t.join(i,"node_modules/npm/bin/npm-cli.js");return await e.access(o),o}}catch{}
throw new Error("npm was not found beside Node or on PATH. Install Node.js with npm and retry.")}
export function npm(e,o,r,n,c=!1){n.throwIfAborted()
;const a=s(r),u=o.indexOf("--outDir"),l=a.RUNNER_WEB_APP_BUILD_LEASE&&u>=0&&o[u+1]?{...a,
RUNNER_WEB_APP_BUILD_OUTPUT:t.resolve(r,o[u+1])}:a;return i(process.execPath,[e,"--prefix",r,...o],r,n,{env:l,quiet:c,
exclusive:"ls"===o[0]||"run"===o[0]&&"build"===o[1]}).then(e=>e.code)}function a(e,o){const i=t.relative(e,o)
;return""!==i&&!i.startsWith(".."+t.sep)&&".."!==i&&!t.isAbsolute(i)}function u(e,t){if(!e)return!0
;if(e.includes("!"+t))return!1;const o=e.filter(e=>!e.startsWith("!"));return 0===o.length||o.includes(t)}
async function l(o,i,r){if(!i)return!0;const n=r.slice(r.lastIndexOf("node_modules/")+13)
;for(const[s,c]of Object.entries(i)){
if(!(c.dependencies?.[n]||c.optionalDependencies?.[n]||""===s&&c.devDependencies?.[n]))continue;let a=s;for(;;){
const c=t.posix.join(a,"node_modules",n);if(i[c]){
if(c===r&&await e.access(t.join(o,s,"package.json")).then(()=>!0,()=>!1))return!0;break}if(!a)break
;const u=t.posix.dirname(a);a="."===u?"":u}}return!1}export async function lockMatches(o,i){let r;try{
r=JSON.parse(await e.readFile(t.join(o,"package-lock.json"),"utf8"))}catch(e){if("ENOENT"===e.code)return!0;throw e}
const n="linux"===process.platform?process.report.getReport().header.glibcVersionRuntime?"glibc":"musl":void 0,s=r.packages?Object.entries(r.packages).filter(([e])=>e.startsWith("node_modules/")):Object.entries(r.dependencies||{}).map(([e,t])=>["node_modules/"+e,t])
;if(r.packages){const e=r.packages[""];if(!e)return!1
;for(const t of["dependencies","devDependencies","optionalDependencies"]){
const o=e=>JSON.stringify(Object.entries(e||{}).sort(([e],[t])=>e.localeCompare(t)));if(o(e[t])!==o(i[t]))return!1}}
for(const[i,c]of s){if(!u(c.os,process.platform)||!u(c.cpu,process.arch)||n&&!u(c.libc,n))continue
;const s=t.resolve(o,i);if(!a(o,s))throw new Error("Lockfile dependency path escapes this checkout.");let d;try{
d=JSON.parse(await e.readFile(t.join(s,"package.json"),"utf8"))}catch(e){
if("ENOENT"===e.code&&c.optional&&!await l(o,r.packages,i))continue;return!1}
if(!c.link&&c.version&&d.version!==c.version)return!1}return!0}export async function configuration(o,i){i||=await c(o,{
requireApplied:!0})
;const s=r(t.join(o,"package.json")).resolve("vite"),u=t.join(o,"node_modules","vite"),l=await e.realpath(u)
;if(!s.startsWith(l+t.sep))throw new Error("Vite must resolve from this checkout's installed dependencies.")
;const{resolveConfig:d}=await(import(n(s).href)),p=await d({root:o
},"build","production","production"),f=[p.root,p.envDir,p.publicDir].filter(Boolean).map(e=>t.resolve(e)),h=t.resolve(p.root,p.build.outDir),m=t.relative(o,h).split(t.sep)[0]
;if(!a(o,h)||["node_modules",".runner",".project-config",".git","src","public","tests"].includes(m))throw new Error("Vite build.outDir must be a dedicated directory inside this checkout.")
;if(f.some(e=>e===h||a(h,e)))throw new Error("Vite build.outDir cannot contain the application root, publicDir or envDir.")
;const w=await e.realpath(h).catch(e=>{if("ENOENT"===e.code)return h;throw e});let b=t.dirname(h)
;for(;b!==o&&!await e.access(b).then(()=>!0,()=>!1);)b=t.dirname(b)
;if(w!==h||await e.realpath(b)!==b)throw new Error("Vite build.outDir must use a plain checkout directory without filesystem indirection.")
;for(const e of[p.root,p.envDir,p.publicDir].filter(Boolean))if(t.resolve(e)!==o&&!a(o,t.resolve(e)))throw new Error("Vite root, envDir and publicDir must be inside this checkout.")
;if(!p.build.write||p.build.lib||p.build.ssr||p.build.watch)throw new Error("This launcher requires a finite Vite browser build with HTML output.")
;const j=t.join(o,"test-results"),v=!f.some(e=>e===j||a(j,e)),E=t.resolve(p.cacheDir)
;if(!a(o,E)||f.some(e=>E===e||a(E,e))||E===h||a(E,h))throw new Error("Vite cacheDir must be a dedicated generated directory inside the project for snapshot builds.")
;return{output:h,cache:E,base:p.base.startsWith("/")?p.base:"/",excludeTestResults:v,sourceDirectories:f}}
