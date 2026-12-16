import t from"node:fs/promises";import e from"node:path";import{pathToFileURL as r}from"node:url"
;import{withBuildOwnership as n}from"./ownership.mjs";import{settled as a,joinCommands as o}from"./command.mjs"
;import{adapterFor as i,preparationBlock as s}from"./targets.mjs"
;import{beginResult as c,publishResult as p,discardResult as l}from"./output.mjs"
;import{captureReleaseInputs as d,productInventory as w}from"./release-evidence.mjs"
;import{localSettings as u}from"./local-settings.mjs";import{useSnapshot as h}from"./snapshot.mjs"
;import{acquireWebSnapshot as m,checkSharedPaths as f,frontendLayout as g}from"./web-snapshot.mjs"
;import{buildTool as j}from"./project.mjs";export class PreparationBlocked extends Error{}
export async function settings(e){const r={
...JSON.parse(await t.readFile(new URL("../config.json",import.meta.url),"utf8")),...await u(e)}
;if(1!==r.schema||"boolean"!=typeof r.allowDependencyInstall)throw new Error("Build configuration requires schema 1 and boolean allowDependencyInstall.")
;return r}async function y(t,e,r,n,a,i,{prepare:c,prepareOnly:p,automatic:l}={}){
a("Checking environment","Validating Node/npm and exact project dependencies.",p?void 0:"prepare")
;let d=await e.inspect(t,n);if(await o(n),n.throwIfAborted(),!1===d.enabled)throw new Error(d.hints.join("\n"))
;if("unavailable"===d.verificationStatus)throw new Error("Implemented target; native verification unavailable. "+d.hints.join("; "))
;if(!d.ready){if(l){const t=s(r,d,i.allowDependencyInstall)
;if(t)throw new PreparationBlocked(t.reason.replaceAll("\n"," "))}
if(!c&&!p)throw new Error("Environment Preparation Required: "+d.hints.join("\n")+"\nChoose Prepare Environment.")
;d=await e.prepare(t,d,n,a,i.allowDependencyInstall),await o(n)}if(n.throwIfAborted(),
!d.ready)throw new PreparationBlocked(d.hints.join("\n"));return d}
const v=t=>e.join(t,".project-config/managed/web-app-launch/cache"),b=new Set(["BUILDWEAVE_ACTIVITY","BUILDWEAVE_CANCEL_FILE"])
;function E(t){const e=Object.entries(process.env).filter(([t])=>!b.has(t))
;return e.sort(([t],[e])=>t.localeCompare(e)),{config:t,environment:e}}
export async function executeTarget(r,s,d,w,u,{prepare:b=!1,prepareOnly:C=!1,automatic:S=!1,method:O="snapshot",resultFile:x,context:_}={}){
if("snapshot"!==O&&"immediate"!==O)throw new Error("Unsupported Web App build method.");const k=x&&e.dirname(x)
;if(x&&(e.dirname(k)!==e.join(e.dirname(s),"temp","invocations")||!/^[a-f0-9]{32}$/.test(e.basename(k))||e.basename(x)!==e.basename(k)+".json"||await t.realpath(k)!==k||(await t.readdir(k)).length))throw new Error("Invalid invocation result path.")
;const D=i(d);if(_){
const q=JSON.parse(await t.readFile(e.join(r,j,"release-binding.json"),"utf8")),J=e.relative(_.repository_root??r,r).split(e.sep).join("/")||"."
;if(_.project_root!==r||q.project_id!==_.project_id||J!==_.project_path||".."===J||J.startsWith("../")||e.isAbsolute(J))throw new Error("Build context does not match the installed Project.")
}let L;try{L=await settings(s)}catch(R){
throw new Error("Build settings are unreadable or invalid. Check config.json and local/settings.json.",{cause:R})}
const N={prepare:b,prepareOnly:C,automatic:S},P=t=>n(r,v(r),w,u,t);if(C)return P(async()=>(await y(r,D,d,w,u,L,N),{
verificationStatus:"environment-ready"}));await f(r,_);const F=await c(s,k);try{let T;const U=async()=>{try{
return await P(V)}catch(t){throw a(w)&&await(T?.dispose()),t}};async function V(){let t;b&&await y(r,D,d,w,u,L,N),
u("Capturing build inputs","Collecting working-tree sources and protecting selected dependencies.","prepare");try{
t=await g(r,w)}catch(t){
throw w.throwIfAborted(),b||await y(r,D,d,w,u,L),new Error("Build snapshot acquisition failed for frontend configuration. Check project-local source and generated paths.",{
cause:t})}return T=await m(r,F,d.id,t,w,_),{...T,layout:t}}const W="immediate"===O?await P(async()=>{
const t=await y(r,D,d,w,u,L,N),e=await g(r,w);return B(r,d,D,t,e,F.output,L,w,u)
}):await h(U,t=>A(t,d.id,F.output,L,w,u),E(L),w,u)
;"1"===process.env.BUILDWEAVE_ACTIVITY&&u("Publishing native output","Retaining verified products and release evidence.","publish"),
await o(w),w.throwIfAborted();const Y=await p(F,W.target,W.inventory,W.snapshot,W.release,w,Boolean(k),W.preview,O,_)
;return x&&await I(x,Y),Y}catch($){throw a(w)?await l(F):$.retained=F.staging,$}}async function I(r,n){
if(await t.mkdir(e.dirname(r),{recursive:!0
}),await t.realpath(e.dirname(r))!==e.dirname(r))throw new Error("Indirect invocation path.");const a=JSON.stringify({
schema:1,invocation:e.basename(r,".json"),result:e.join(n.location,"result.json"),resultSha256:n.resultSha256
})+"\n",o=r+".tmp";await t.writeFile(o,a,{flag:"wx"});try{await t.rename(o,r)}finally{await t.rm(o,{force:!0})}}
async function A(t,n,a,o,i,s){
const c=t.root,p=e.join(c,j,"src"),l=t=>import(r(e.join(p,t)).href),d=await l("targets.mjs"),w=(await d.targetDefinitions(c)).find(t=>t.id===n)
;if(!w)throw new Error("Build snapshot target changed during acquisition. Retry the selected target.")
;const u=d.adapterFor(w),h=await y(c,u,w,i,s,o),{frontendLayout:m}=await l("web-snapshot.mjs");let f;try{f=await m(c,i)
}catch(t){throw i.throwIfAborted(),new Error("Build snapshot could not resolve the captured frontend configuration.",{
cause:t})}
if(JSON.stringify(f)!==JSON.stringify(t.layout))throw new Error("Build snapshot frontend configuration changed during acquisition. Retry with stable input and output paths.")
;return(await l("ownership.mjs")).withBuildOwnership(c,v(c),i,()=>{},()=>B(c,w,u,h,f,a,o,i,s))}
async function B(t,e,r,n,a,o,i,s,c){const p=await d(t,e),l=await r.build({root:t,output:o,environment:n,signal:s,
stage:c,config:i,frontend:a})
;if("verified"!==l.verificationStatus)throw new Error("Adapter did not return verified product evidence.");const u={
node:process.version,platform:process.platform,arch:process.arch,...n.versions},h=await w(o,s);return{...l,inventory:h,
target:e,release:p,toolchain:u}}
