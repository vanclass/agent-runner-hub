import t from"node:fs/promises";import e from"node:path";import{pathToFileURL as n}from"node:url"
;import{withBuildOwnership as r}from"./ownership.mjs";import{adapterFor as a,preparationBlock as i}from"./targets.mjs"
;import{beginResult as o,publishResult as s,discardResult as c}from"./output.mjs"
;import{captureReleaseInputs as p}from"./release-evidence.mjs";import{localSettings as l}from"./local-settings.mjs"
;import{useSnapshot as d}from"./snapshot.mjs"
;import{acquireWebSnapshot as u,buildTool as w,frontendLayout as f}from"./web-snapshot.mjs"
;export class PreparationBlocked extends Error{}export async function settings(e){const n={
...JSON.parse(await t.readFile(new URL("../config.json",import.meta.url),"utf8")),...await l(e)}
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
const m=t=>e.join(t,".project-config/managed/web-app-launch/cache"),g=new Set(["BUILDWEAVE_ACTIVITY","BUILDWEAVE_CANCEL_FILE"])
;function y(t){const e=Object.entries(process.env).filter(([t])=>!g.has(t))
;return e.sort(([t],[e])=>t.localeCompare(e)),{config:t,environment:e}}
export async function executeTarget(n,i,p,l,w,{prepare:g=!1,prepareOnly:E=!1,automatic:b=!1,resultFile:I}={}){
const B=I&&e.dirname(I)
;if(I&&(e.dirname(B)!==e.join(e.dirname(i),"temp","invocations")||!/^[a-f0-9]{32}$/.test(e.basename(B))||e.basename(I)!==e.basename(B)+".json"||await t.realpath(B)!==B||(await t.readdir(B)).length))throw new Error("Invalid invocation result path.")
;const A=a(p);let C;try{C=await settings(i)}catch(x){
throw new Error("Build snapshot settings are unreadable or invalid. Check config.json and local/settings.json.",{cause:x
})}const S={prepare:g,prepareOnly:E,automatic:b},O=t=>r(n,m(n),l,w,t,!0);if(E)return O(async()=>(await h(n,A,p,l,w,C,S),
{verificationStatus:"environment-ready"}));const k=await o(i,B);try{let L;const N=async()=>{try{return await O(D)
}catch(t){throw await(L?.dispose()),t}};async function D(){let t;g&&await h(n,A,p,l,w,C,S),
w("Capturing build inputs","Collecting working-tree sources and protecting selected dependencies.","prepare");try{
t=await f(n,l)}catch(t){
throw l.throwIfAborted(),g||await h(n,A,p,l,w,C),new Error("Build snapshot acquisition failed for frontend configuration. Check project-local source and generated paths.",{
cause:t})}return L=await u(n,k,p.id,t,l),{...L,layout:t}}const P=await d(N,t=>j(t,p.id,k.output,C,l,w),y(C),l)
;"1"===process.env.BUILDWEAVE_ACTIVITY&&w("Publishing native output","Retaining verified products and release evidence.","publish")
;const V=await s(k,P.target,P.integrity,P.snapshot,P.release,l,Boolean(B),P.preview);return I&&await v(I,V),V}catch(q){
throw await c(k),q}}async function v(n,r){if(await t.mkdir(e.dirname(n),{recursive:!0}),
await t.realpath(e.dirname(n))!==e.dirname(n))throw new Error("Indirect invocation path.");const a=JSON.stringify({
schema:1,invocation:e.basename(n,".json"),result:e.join(r.location,"result.json"),resultSha256:r.resultSha256
})+"\n",i=n+".tmp";await t.writeFile(i,a,{flag:"wx"});try{await t.rename(i,n)}finally{await t.rm(i,{force:!0})}}
async function j(t,r,a,i,o,s){
const c=t.root,l=e.join(c,w,"src"),d=t=>import(n(e.join(l,t)).href),u=await d("targets.mjs"),f=(await u.targetDefinitions(c)).find(t=>t.id===r)
;if(!f)throw new Error("Build snapshot target changed during acquisition. Retry the selected target.")
;const g=u.adapterFor(f),y=await h(c,g,f,o,s,i),{frontendLayout:v}=await d("web-snapshot.mjs");let j;try{j=await v(c,o)
}catch(t){throw o.throwIfAborted(),new Error("Build snapshot could not resolve the captured frontend configuration.",{
cause:t})}
if(JSON.stringify(j)!==JSON.stringify(t.layout))throw new Error("Build snapshot frontend configuration changed during acquisition. Retry with stable input and output paths.")
;const E=await p(c,f),b=await d("ownership.mjs"),I=await b.withBuildOwnership(c,m(c),o,()=>{},()=>g.build({root:c,
output:a,environment:y,signal:o,stage:s,config:i,frontend:j}),!0)
;if("verified"!==I.verificationStatus||!/^[a-f0-9]{64}$/.test(I.integrity))throw new Error("Adapter did not return verified product evidence.")
;const B={node:process.version,platform:process.platform,arch:process.arch,...y.versions};return{...I,target:f,
release:E,toolchain:B}}
