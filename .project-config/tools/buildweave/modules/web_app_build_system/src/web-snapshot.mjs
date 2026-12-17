import e from"node:fs/promises";import t from"node:path";import o from"node:os";import{fileURLToPath as r}from"node:url"
;import{buildTool as s,configuration as i}from"./project.mjs";import{foundation as n}from"./foundation.mjs"
;import{acquisitionSpaceError as a,captureFiles as c,under as p}from"./snapshot-files.mjs"
;import{command as d}from"./native/process.mjs"
;const u=".project-config/managed/web-app-tauri/cache",l=(e,o)=>t.relative(e,o).split(t.sep).join("/")
;export async function frontendLayout(e,t){
const o=await d(process.execPath,[r(import.meta.url)],e,t),s=o.stdout.split("\n").findLast(e=>e.startsWith("@buildweave-layout "))
;if(0!==o.code||!s)throw new Error("Unable to load the project-local frontend configuration.")
;return JSON.parse(s.slice(19))}async function h(e){const t=await n(e,{requireApplied:!0}),o=await i(e,t);return{
choice:t,base:o.base,output:l(e,o.output),cache:l(e,o.cache),excludeTestResults:o.excludeTestResults,
sourceDirectories:o.sourceDirectories.map(t=>l(e,t)).filter(Boolean)}}
if(process.argv[1]&&t.resolve(process.argv[1])===r(import.meta.url))try{
console.log("@buildweave-layout "+JSON.stringify(await h(await e.realpath(process.cwd()))))}catch{process.exitCode=1}
function m(e,t,o=[]){return{prefix:e,label:t,generated:o,omit:e=>o.some(t=>p(e,t))}}function f(e,t){
const o=[".vite",".vite-temp",".cache",".vite-web-app-testing"].map(e=>"node_modules/"+e)
;p(t.cache,"node_modules")&&o.push(t.cache);const r=[m("node_modules","frontend npm dependencies",[...new Set(o)])]
;return e.endsWith("-tauri")&&r.push(m(u+"/cli","Tauri CLI dependencies")),
"windows-tauri"===e&&r.push(m(u+"/nsis","verified NSIS tools")),r}function w(e,t){
const o=["local","output","temp",".codex/temp"],r=e.sourceDirectories??[],i=["node_modules",".project-config/managed/web-app-launch/settings.json","src-tauri/target",e.output,e.cache]
;e.excludeTestResults&&i.push("test-results");const n=["src","targets.json","release-binding.json"];return{prefix:"",
label:"working-tree source and project configuration",
omit:e=>!!(e.split("/").includes(".git")||i.some(t=>p(e,t))||["build.cmd","build.sh","build.command"].includes(e))||(!(!o.some(t=>p(e,t))||r.some(t=>p(e,t)||p(t,e)))||(!!/^\.project-config\/managed\/[^/]+\/(?:cache|node_modules)(?:\/|$)/.test(e)||(!(!e.startsWith(".project-config/tools/")||p(e,s)||p(s,e))||(!(!e.startsWith(s+"/")||n.some(t=>p(e,s+"/"+t)))||!!p(e,"src-tauri/gen")))))
}}export async function checkSharedPaths(o,r){let s;try{
s=JSON.parse((await e.readFile(t.join(o,".project-config/project.json"),"utf8")).replace(/^\uFEFF/,""))}catch(e){
if("ENOENT"!==e.code)throw e}const i=s?.shared_dependency_paths??[],n=r?.shared_dependency_paths??[]
;if(!Array.isArray(i)||i.length!==n.length||n.some(e=>!i.includes(e)))throw new Error("Shared dependency configuration changed or is unavailable. Retry through the installed BuildWeave launcher.")
;for(const s of n){
if(t.isAbsolute(s)||s.split(/[\\/]/).includes(".."))throw new Error("Invalid repository-relative shared dependency path.")
;const i=t.resolve(o,t.relative(r.project_root,t.join(r.repository_root,s)))
;if(await e.realpath(i)!==i||!(await e.stat(i)).isDirectory())throw new Error("Invalid shared input directory: "+s)}}
function g(e,t,o){const r="."===t?"":t,s=e=>[r,e].filter(Boolean).join("/"),i=e.map(e=>({...e,prefix:s(e.prefix),
generated:e.generated?.map(s),omit:t=>e.omit(r?t.slice(r.length+1):t)}));for(const e of o){if(!r||p(e,r))continue
;const t=e+"/node_modules";i.push({prefix:e,label:"shared source "+e,shared:!0,
omit:o=>o.split("/").includes(".git")||p(o,t)||p(o,e+"/.project-config")}),i.push(m(t,"shared npm dependencies "+e))}
return i}export async function acquireWebSnapshot(r,s,i,n,p,d){
const u=await e.realpath(process.env.BUILDWEAVE_WEB_TEMP||o.tmpdir()),h=d?.shared_dependency_paths??[],m=h.length?d.repository_root:r,y=h.length?d.project_path:".",j=l(m,u)
;if(!j||!t.isAbsolute(j)&&".."!==j&&!j.startsWith("../"))throw new Error("Build snapshot workspace would be inside the project. Set TEMP/TMPDIR to a directory outside the checkout.")
;let v;try{v=await e.mkdtemp(t.join(u,"bw-"));const o=[w(n,i),...f(i,n)],r=await c(m,v,s,g(o,y,h),p),a=t.join(v,y)
;return await checkSharedPaths(a,d),{root:a,source:r.source,dependencies:r.dependencies,verify:r.verify,async dispose(){
try{await r.recycle()}finally{await e.rm(v,{recursive:!0,force:!0})}}}}catch(t){if(v&&await e.rm(v,{recursive:!0,
force:!0}),"ENOSPC"===t.code)throw p.throwIfAborted(),a(t,v??u,"snapshot storage");throw t}}
