import t from"node:fs/promises";import e from"node:path";import{pathToFileURL as n}from"node:url"
;import{withBuildOwnership as r}from"./ownership.mjs";import{adapterFor as a,preparationBlock as i}from"./targets.mjs"
;import{beginResult as o,publishResult as s,discardResult as c}from"./output.mjs"
;import{captureReleaseInputs as p,productInventory as l}from"./release-evidence.mjs"
;import{localSettings as d}from"./local-settings.mjs";import{useSnapshot as u}from"./snapshot.mjs"
;import{acquireWebSnapshot as w,frontendLayout as m}from"./web-snapshot.mjs";import{buildTool as f}from"./project.mjs"
;export class PreparationBlocked extends Error{}export async function settings(e){const n={
...JSON.parse(await t.readFile(new URL("../config.json",import.meta.url),"utf8")),...await d(e)}
;if(1!==n.schema||"boolean"!=typeof n.allowDependencyInstall)throw new Error("Build configuration requires schema 1 and boolean allowDependencyInstall.")
;return n}async function h(t,e,n,r,a,o,{prepare:s,prepareOnly:c,automatic:p}={}){
a("Checking environment","Validating Node/npm and exact project dependencies.",c?void 0:"prepare")
;let l=await e.inspect(t,r);if(!1===l.enabled)throw new Error(l.hints.join("\n"))
;if("unavailable"===l.verificationStatus)throw new Error("Implemented target; native verification unavailable. "+l.hints.join("; "))
;if(!l.ready){if(p){const t=i(n,l,o.allowDependencyInstall)
;if(t)throw new PreparationBlocked(t.reason.replaceAll("\n"," "))}
if(!s&&!c)throw new Error("Environment Preparation Required: "+l.hints.join("\n")+"\nChoose Prepare Environment.")
;l=await e.prepare(t,l,r,a,o.allowDependencyInstall)}
if(r.throwIfAborted(),!l.ready)throw new PreparationBlocked(l.hints.join("\n"));return l}
const g=t=>e.join(t,".project-config/managed/web-app-launch/cache"),y=new Set(["BUILDWEAVE_ACTIVITY","BUILDWEAVE_CANCEL_FILE"])
;function v(t){const e=Object.entries(process.env).filter(([t])=>!y.has(t))
;return e.sort(([t],[e])=>t.localeCompare(e)),{config:t,environment:e}}
export async function executeTarget(n,i,p,l,d,{prepare:f=!1,prepareOnly:y=!1,automatic:I=!1,method:B="snapshot",resultFile:A}={}){
if("snapshot"!==B&&"immediate"!==B)throw new Error("Unsupported Web App build method.");const C=A&&e.dirname(A)
;if(A&&(e.dirname(C)!==e.join(e.dirname(i),"temp","invocations")||!/^[a-f0-9]{32}$/.test(e.basename(C))||e.basename(A)!==e.basename(C)+".json"||await t.realpath(C)!==C||(await t.readdir(C)).length))throw new Error("Invalid invocation result path.")
;const S=a(p);let O;try{O=await settings(i)}catch(N){
throw new Error("Build settings are unreadable or invalid. Check config.json and local/settings.json.",{cause:N})}
const k={prepare:f,prepareOnly:y,automatic:I},D=t=>r(n,g(n),l,d,t,!0);if(y)return D(async()=>(await h(n,S,p,l,d,O,k),{
verificationStatus:"environment-ready"}));const x=await o(i,C);try{let P;const V=async()=>{try{return await D(L)
}catch(t){throw await(P?.dispose()),t}};async function L(){let t;f&&await h(n,S,p,l,d,O,k),
d("Capturing build inputs","Collecting working-tree sources and protecting selected dependencies.","prepare");try{
t=await m(n,l)}catch(t){
throw l.throwIfAborted(),f||await h(n,S,p,l,d,O),new Error("Build snapshot acquisition failed for frontend configuration. Check project-local source and generated paths.",{
cause:t})}return P=await w(n,x,p.id,t,l),{...P,layout:t}}const q="immediate"===B?await D(async()=>{
const t=await h(n,S,p,l,d,O,k),e=await m(n,l);return E(n,p,S,t,e,x.output,O,l,d)
}):await u(V,t=>b(t,p.id,x.output,O,l,d),v(O),l,d)
;"1"===process.env.BUILDWEAVE_ACTIVITY&&d("Publishing native output","Retaining verified products and release evidence.","publish")
;const F=await s(x,q.target,q.inventory,q.snapshot,q.release,l,Boolean(C),q.preview,B);return A&&await j(A,F),F
}catch(R){throw await c(x),R}}async function j(n,r){if(await t.mkdir(e.dirname(n),{recursive:!0}),
await t.realpath(e.dirname(n))!==e.dirname(n))throw new Error("Indirect invocation path.");const a=JSON.stringify({
schema:1,invocation:e.basename(n,".json"),result:e.join(r.location,"result.json"),resultSha256:r.resultSha256
})+"\n",i=n+".tmp";await t.writeFile(i,a,{flag:"wx"});try{await t.rename(i,n)}finally{await t.rm(i,{force:!0})}}
async function b(t,r,a,i,o,s){
const c=t.root,p=e.join(c,f,"src"),l=t=>import(n(e.join(p,t)).href),d=await l("targets.mjs"),u=(await d.targetDefinitions(c)).find(t=>t.id===r)
;if(!u)throw new Error("Build snapshot target changed during acquisition. Retry the selected target.")
;const w=d.adapterFor(u),m=await h(c,w,u,o,s,i),{frontendLayout:y}=await l("web-snapshot.mjs");let v;try{v=await y(c,o)
}catch(t){throw o.throwIfAborted(),new Error("Build snapshot could not resolve the captured frontend configuration.",{
cause:t})}
if(JSON.stringify(v)!==JSON.stringify(t.layout))throw new Error("Build snapshot frontend configuration changed during acquisition. Retry with stable input and output paths.")
;return(await l("ownership.mjs")).withBuildOwnership(c,g(c),o,()=>{},()=>E(c,u,w,m,v,a,i,o,s),!0)}
async function E(t,e,n,r,a,i,o,s,c){const d=await p(t,e),u=await n.build({root:t,output:i,environment:r,signal:s,
stage:c,config:o,frontend:a})
;if("verified"!==u.verificationStatus)throw new Error("Adapter did not return verified product evidence.");const w={
node:process.version,platform:process.platform,arch:process.arch,...r.versions},m=await l(i,s);return{...u,inventory:m,
target:e,release:d,toolchain:w}}
