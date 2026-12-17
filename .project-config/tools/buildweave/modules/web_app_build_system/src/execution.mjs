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
const v=t=>e.join(t,".project-config/managed/web-app-launch/cache"),E=new Set(["BUILDWEAVE_ACTIVITY","BUILDWEAVE_CANCEL_FILE","BUILDWEAVE_WEB_HOST","BUILDWEAVE_WEB_TEMP","BUILDWEAVE_WEB_GUARD"])
;function b(t){const e=Object.entries(process.env).filter(([t])=>!E.has(t))
;return e.sort(([t],[e])=>t.localeCompare(e)),{config:t,environment:e}}
export async function executeTarget(r,s,d,w,u,{prepare:E=!1,prepareOnly:_=!1,automatic:D=!1,method:S="snapshot",resultFile:C,context:O}={}){
if("snapshot"!==S&&"immediate"!==S)throw new Error("Unsupported Web App build method.");const W=C&&e.dirname(C)
;if(C&&(e.dirname(W)!==e.join(e.dirname(s),"temp","invocations")||!/^[a-f0-9]{32}$/.test(e.basename(W))||e.basename(C)!==e.basename(W)+".json"||await t.realpath(W)!==W||(await t.readdir(W)).length))throw new Error("Invalid invocation result path.")
;const L=i(d);if(O){
const N=JSON.parse(await t.readFile(e.join(r,j,"release-binding.json"),"utf8")),T=e.relative(O.repository_root??r,r).split(e.sep).join("/")||"."
;if(O.project_root!==r||N.project_id!==O.project_id||T!==O.project_path||".."===T||T.startsWith("../")||e.isAbsolute(T))throw new Error("Build context does not match the installed Project.")
}let x;try{x=await settings(s)}catch(F){
throw new Error("Build settings are unreadable or invalid. Check config.json and local/settings.json.",{cause:F})}
const U={prepare:E,prepareOnly:_,automatic:D},V=t=>n(r,v(r),w,u,t);if(_)return V(async()=>(await y(r,L,d,w,u,x,U),{
verificationStatus:"environment-ready"}));await f(r,O);const k=await c(s,W);try{let R;const q=async()=>{try{
return await V(P)}catch(t){throw a(w)&&await(R?.dispose()),t}};async function P(){let t;E&&await y(r,L,d,w,u,x,U),
u("Capturing build inputs","Collecting working-tree sources and protecting selected dependencies.","prepare");try{
t=await g(r,w)}catch(t){
throw w.throwIfAborted(),E||await y(r,L,d,w,u,x),new Error("Build snapshot acquisition failed for frontend configuration. Check project-local source and generated paths.",{
cause:t})}return R=await m(r,k,d.id,t,w,O),{...R,layout:t}}const J="immediate"===S?await V(async()=>{
const t=await y(r,L,d,w,u,x,U),e=await g(r,w);return A(r,d,L,t,e,k.output,x,w,u)
}):await h(q,t=>B(t,d.id,k.output,x,w,u),b(x),w,u)
;"1"===process.env.BUILDWEAVE_ACTIVITY&&u("Publishing native output","Retaining verified products and release evidence.","publish"),
await o(w),w.throwIfAborted();const Y=await p(k,J.target,J.inventory,J.snapshot,J.release,w,Boolean(W),J.preview,S,O)
;return C&&await I(C,Y),Y}catch(G){throw a(w)?await l(k):G.retained=k.staging,G}}async function I(r,n){
if(await t.mkdir(e.dirname(r),{recursive:!0
}),await t.realpath(e.dirname(r))!==e.dirname(r))throw new Error("Indirect invocation path.");const a=JSON.stringify({
schema:1,invocation:e.basename(r,".json"),result:e.join(n.location,"result.json"),resultSha256:n.resultSha256
})+"\n",o=r+".tmp";await t.writeFile(o,a,{flag:"wx"});try{await t.rename(o,r)}finally{await t.rm(o,{force:!0})}}
async function B(t,n,a,o,i,s){
const c=t.root,p=e.join(c,j,"src"),l=t=>import(r(e.join(p,t)).href),d=await l("targets.mjs"),w=(await d.targetDefinitions(c)).find(t=>t.id===n)
;if(!w)throw new Error("Build snapshot target changed during acquisition. Retry the selected target.")
;const u=d.adapterFor(w),h=await y(c,u,w,i,s,o),{frontendLayout:m}=await l("web-snapshot.mjs");let f;try{f=await m(c,i)
}catch(t){throw i.throwIfAborted(),new Error("Build snapshot could not resolve the captured frontend configuration.",{
cause:t})}
if(JSON.stringify(f)!==JSON.stringify(t.layout))throw new Error("Build snapshot frontend configuration changed during acquisition. Retry with stable input and output paths.")
;return(await l("ownership.mjs")).withBuildOwnership(c,v(c),i,()=>{},()=>A(c,w,u,h,f,a,o,i,s))}
async function A(t,e,r,n,a,o,i,s,c){const p=await d(t,e),l=await r.build({root:t,output:o,environment:n,signal:s,
stage:c,config:i,frontend:a})
;if("verified"!==l.verificationStatus)throw new Error("Adapter did not return verified product evidence.");const u={
node:process.version,platform:process.platform,arch:process.arch,...n.versions},h=await w(o,s);return{...l,inventory:h,
target:e,release:p,toolchain:u}}
