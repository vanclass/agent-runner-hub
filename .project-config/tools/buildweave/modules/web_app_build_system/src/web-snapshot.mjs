import e from"node:fs/promises";import t from"node:path";import o from"node:os";import{fileURLToPath as r}from"node:url"
;import{buildTool as s,configuration as i}from"./project.mjs";import{foundation as c}from"./foundation.mjs"
;import{acquisitionSpaceError as a,captureFiles as n,under as u}from"./snapshot-files.mjs"
;import{command as p}from"./native/process.mjs"
;const d=".project-config/managed/web-app-tauri/cache",l=(e,o)=>t.relative(e,o).split(t.sep).join("/")
;export async function frontendLayout(e,t){
const o=await p(process.execPath,[r(import.meta.url)],e,t),s=o.stdout.split("\n").findLast(e=>e.startsWith("@buildweave-layout "))
;if(0!==o.code||!s)throw new Error("Unable to load the project-local frontend configuration.")
;return JSON.parse(s.slice(19))}async function m(e){const t=await c(e,{requireApplied:!0}),o=await i(e,t);return{
choice:t,base:o.base,output:l(e,o.output),cache:l(e,o.cache),excludeTestResults:o.excludeTestResults,
sourceDirectories:o.sourceDirectories.map(t=>l(e,t)).filter(Boolean)}}
if(process.argv[1]&&t.resolve(process.argv[1])===r(import.meta.url))try{
console.log("@buildweave-layout "+JSON.stringify(await m(await e.realpath(process.cwd()))))}catch{process.exitCode=1}
function f(e,t,o=[]){return{prefix:e,label:t,generated:o,omit:e=>o.some(t=>u(e,t))}}function h(e,t){
const o=[".vite",".vite-temp",".cache",".vite-web-app-testing"].map(e=>"node_modules/"+e)
;u(t.cache,"node_modules")&&o.push(t.cache);const r=[f("node_modules","frontend npm dependencies",[...new Set(o)])]
;return e.endsWith("-tauri")&&r.push(f(d+"/cli","Tauri CLI dependencies")),
"windows-tauri"===e&&r.push(f(d+"/nsis","verified NSIS tools")),r}function w(e,t){
const o=["local","output","temp",".codex/temp"],r=e.sourceDirectories??[],i=["node_modules",".project-config/managed/web-app-launch/settings.json","src-tauri/target",e.output,e.cache]
;e.excludeTestResults&&i.push("test-results");const c=["src","targets.json","release-binding.json"];return{prefix:"",
label:"working-tree source and project configuration",
omit:e=>!!(e.split("/").includes(".git")||i.some(t=>u(e,t))||["build.cmd","build.sh","build.command"].includes(e))||(!(!o.some(t=>u(e,t))||r.some(t=>u(e,t)||u(t,e)))||(!!/^\.project-config\/managed\/[^/]+\/(?:cache|node_modules)(?:\/|$)/.test(e)||(!(!e.startsWith(".project-config/tools/")||u(e,s)||u(s,e))||(!(!e.startsWith(s+"/")||c.some(t=>u(e,s+"/"+t)))||!!u(e,"src-tauri/gen")))))
}}export async function acquireWebSnapshot(r,s,i,c,u){const p=await e.realpath(o.tmpdir()),d=l(r,p)
;if(!d||!t.isAbsolute(d)&&".."!==d&&!d.startsWith("../"))throw new Error("Build snapshot workspace would be inside the project. Set TEMP/TMPDIR to a directory outside the checkout.")
;let m;try{m=await e.mkdtemp(t.join(p,"bw-"));const o=[w(c,i),...h(i,c)],a=await n(r,m,s,o,u);return{root:m,
source:a.source,dependencies:a.dependencies,verify:a.verify,async dispose(){try{await a.recycle()}finally{await e.rm(m,{
recursive:!0,force:!0})}}}}catch(t){if(m&&await e.rm(m,{recursive:!0,force:!0}),
"ENOSPC"===t.code)throw u.throwIfAborted(),a(t,m??p,"snapshot storage");throw t}}
