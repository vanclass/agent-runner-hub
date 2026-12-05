import t from"node:fs/promises";import e from"node:path";import{pathToFileURL as r}from"node:url"
;import{withBuildOwnership as n}from"./ownership.mjs";import{adapterFor as a,preparationBlock as i}from"./targets.mjs"
;import{beginResult as o,publishResult as s,discardResult as c}from"./output.mjs"
;import{captureReleaseInputs as p}from"./release-evidence.mjs";import{localSettings as l}from"./local-settings.mjs"
;import{useSnapshot as d}from"./snapshot.mjs"
;import{acquireWebSnapshot as u,frontendLayout as w}from"./web-snapshot.mjs";import{buildTool as f}from"./project.mjs"
;export class PreparationBlocked extends Error{}export async function settings(e){const r={
...JSON.parse(await t.readFile(new URL("../config.json",import.meta.url),"utf8")),...await l(e)}
;if(1!==r.schema||"boolean"!=typeof r.allowDependencyInstall)throw new Error("Build configuration requires schema 1 and boolean allowDependencyInstall.")
;return r}async function h(t,e,r,n,a,o,{prepare:s,prepareOnly:c,automatic:p}={}){
a("Checking environment","Validating Node/npm and exact project dependencies.",c?void 0:"prepare")
;let l=await e.inspect(t,n);if(!1===l.enabled)throw new Error(l.hints.join("\n"))
;if("unavailable"===l.verificationStatus)throw new Error("Implemented target; native verification unavailable. "+l.hints.join("; "))
;if(!l.ready){if(p){const t=i(r,l,o.allowDependencyInstall)
;if(t)throw new PreparationBlocked(t.reason.replaceAll("\n"," "))}
if(!s&&!c)throw new Error("Environment Preparation Required: "+l.hints.join("\n")+"\nChoose Prepare Environment.")
;l=await e.prepare(t,l,n,a,o.allowDependencyInstall)}
if(n.throwIfAborted(),!l.ready)throw new PreparationBlocked(l.hints.join("\n"));return l}
const m=t=>e.join(t,".project-config/managed/web-app-launch/cache"),g=new Set(["BUILDWEAVE_ACTIVITY","BUILDWEAVE_CANCEL_FILE"])
;function y(t){const e=Object.entries(process.env).filter(([t])=>!g.has(t))
;return e.sort(([t],[e])=>t.localeCompare(e)),{config:t,environment:e}}
export async function executeTarget(r,i,p,l,f,{prepare:g=!1,prepareOnly:E=!1,automatic:b=!1,resultFile:I}={}){
const B=I&&e.dirname(I)
;if(I&&(e.dirname(B)!==e.join(e.dirname(i),"temp","invocations")||!/^[a-f0-9]{32}$/.test(e.basename(B))||e.basename(I)!==e.basename(B)+".json"||await t.realpath(B)!==B||(await t.readdir(B)).length))throw new Error("Invalid invocation result path.")
;const A=a(p);let C;try{C=await settings(i)}catch(x){
throw new Error("Build snapshot settings are unreadable or invalid. Check config.json and local/settings.json.",{cause:x
})}const S={prepare:g,prepareOnly:E,automatic:b},O=t=>n(r,m(r),l,f,t,!0);if(E)return O(async()=>(await h(r,A,p,l,f,C,S),
{verificationStatus:"environment-ready"}));const k=await o(i,B);try{let L;const N=async()=>{try{return await O(D)
}catch(t){throw await(L?.dispose()),t}};async function D(){let t;g&&await h(r,A,p,l,f,C,S),
f("Capturing build inputs","Collecting working-tree sources and protecting selected dependencies.","prepare");try{
t=await w(r,l)}catch(t){
throw l.throwIfAborted(),g||await h(r,A,p,l,f,C),new Error("Build snapshot acquisition failed for frontend configuration. Check project-local source and generated paths.",{
cause:t})}return L=await u(r,k,p.id,t,l),{...L,layout:t}}const P=await d(N,t=>j(t,p.id,k.output,C,l,f),y(C),l)
;"1"===process.env.BUILDWEAVE_ACTIVITY&&f("Publishing native output","Retaining verified products and release evidence.","publish")
;const V=await s(k,P.target,P.integrity,P.snapshot,P.release,l,Boolean(B),P.preview);return I&&await v(I,V),V}catch(q){
throw await c(k),q}}async function v(r,n){if(await t.mkdir(e.dirname(r),{recursive:!0}),
await t.realpath(e.dirname(r))!==e.dirname(r))throw new Error("Indirect invocation path.");const a=JSON.stringify({
schema:1,invocation:e.basename(r,".json"),result:e.join(n.location,"result.json"),resultSha256:n.resultSha256
})+"\n",i=r+".tmp";await t.writeFile(i,a,{flag:"wx"});try{await t.rename(i,r)}finally{await t.rm(i,{force:!0})}}
async function j(t,n,a,i,o,s){
const c=t.root,l=e.join(c,f,"src"),d=t=>import(r(e.join(l,t)).href),u=await d("targets.mjs"),w=(await u.targetDefinitions(c)).find(t=>t.id===n)
;if(!w)throw new Error("Build snapshot target changed during acquisition. Retry the selected target.")
;const g=u.adapterFor(w),y=await h(c,g,w,o,s,i),{frontendLayout:v}=await d("web-snapshot.mjs");let j;try{j=await v(c,o)
}catch(t){throw o.throwIfAborted(),new Error("Build snapshot could not resolve the captured frontend configuration.",{
cause:t})}
if(JSON.stringify(j)!==JSON.stringify(t.layout))throw new Error("Build snapshot frontend configuration changed during acquisition. Retry with stable input and output paths.")
;const E=await p(c,w),b=await d("ownership.mjs"),I=await b.withBuildOwnership(c,m(c),o,()=>{},()=>g.build({root:c,
output:a,environment:y,signal:o,stage:s,config:i,frontend:j}),!0)
;if("verified"!==I.verificationStatus||!/^[a-f0-9]{64}$/.test(I.integrity))throw new Error("Adapter did not return verified product evidence.")
;const B={node:process.version,platform:process.platform,arch:process.arch,...y.versions};return{...I,target:w,
release:E,toolchain:B}}
