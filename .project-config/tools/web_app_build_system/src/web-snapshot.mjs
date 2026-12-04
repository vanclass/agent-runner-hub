import e from"node:fs/promises";import t from"node:path";import o from"node:os";import{fileURLToPath as s}from"node:url"
;import{configuration as r}from"./project.mjs";import{foundation as i}from"./foundation.mjs"
;import{captureFiles as n,under as c}from"./snapshot-files.mjs";import{command as a}from"./native/process.mjs"
;export const buildTool=".project-config/tools/web_app_build_system"
;const u=".project-config/managed/web-app-tauri/cache",p=(e,o)=>t.relative(e,o).split(t.sep).join("/")
;export async function frontendLayout(e,t){
const o=await a(process.execPath,[s(import.meta.url)],e,t),r=o.stdout.split("\n").findLast(e=>e.startsWith("@buildweave-layout "))
;if(0!==o.code||!r)throw new Error("Unable to load the project-local frontend configuration.")
;return JSON.parse(r.slice(19))}async function d(e){const t=await i(e,{requireApplied:!0}),o=await r(e,t);return{
choice:t,base:o.base,output:p(e,o.output),cache:p(e,o.cache),excludeTestResults:o.excludeTestResults}}
if(process.argv[1]&&t.resolve(process.argv[1])===s(import.meta.url))try{
console.log("@buildweave-layout "+JSON.stringify(await d(await e.realpath(process.cwd()))))}catch{process.exitCode=1}
function l(e,t,o=[]){return{prefix:e,label:t,generated:o,omit:e=>o.some(t=>c(e,t))}}function m(e,t){
const o=[".vite",".vite-temp",".cache",".vite-web-app-testing"].map(e=>"node_modules/"+e)
;c(t.cache,"node_modules")&&o.push(t.cache);const s=[l("node_modules","frontend npm dependencies",[...new Set(o)])]
;return e.endsWith("-tauri")&&s.push(l(u+"/cli","Tauri CLI dependencies")),
"windows-tauri"===e&&s.push(l(u+"/nsis","verified NSIS tools")),s}function f(e,t){
const o=["node_modules",".project-config/managed/web-app-launch/settings.json","src-tauri/target",e.output,e.cache]
;e.excludeTestResults&&o.push("test-results");const s=["src","targets.json","release-binding.json"];return{prefix:"",
label:"working-tree source and project configuration",
omit:e=>!!(e.split("/").includes(".git")||o.some(t=>c(e,t))||["build.cmd","build.sh","build.command"].includes(e))||(!!/^\.project-config\/managed\/[^/]+\/(?:cache|node_modules)(?:\/|$)/.test(e)||(!(!e.startsWith(".project-config/tools/")||c(e,buildTool))||(!(!e.startsWith(buildTool+"/")||s.some(t=>c(e,buildTool+"/"+t)))||!!c(e,"src-tauri/gen"))))
}}export async function acquireWebSnapshot(s,r,i,c,a){const u=await e.realpath(o.tmpdir()),d=p(s,u)
;if(!d||!t.isAbsolute(d)&&".."!==d&&!d.startsWith("../"))throw new Error("Build snapshot workspace would be inside the project. Set TEMP/TMPDIR to a directory outside the checkout.")
;const l=await e.mkdtemp(t.join(u,"bw-"));try{const t=[f(c,i),...m(i,c)],o=await n(s,l,r,t,a);return{root:l,
source:o.source,dependencies:o.dependencies,verify:o.verify,async dispose(){try{await o.recycle()}finally{await e.rm(l,{
recursive:!0,force:!0})}}}}catch(t){throw await e.rm(l,{recursive:!0,force:!0}),t}}
