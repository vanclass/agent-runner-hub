import e from"node:fs/promises";import t from"node:path";import{withBuildOwnership as n}from"./ownership.mjs"
;import{adapterFor as r,preparationBlock as i}from"./targets.mjs"
;import{beginResult as a,publishResult as o,discardResult as s}from"./output.mjs"
;import{captureReleaseInputs as c}from"./release-evidence.mjs";import{localSettings as p}from"./local-settings.mjs"
;export class PreparationBlocked extends Error{}export async function settings(t){const n={
...JSON.parse(await e.readFile(new URL("../config.json",import.meta.url),"utf8")),...await p(t)}
;if(1!==n.schema||"boolean"!=typeof n.allowDependencyInstall)throw new Error("Build configuration requires schema 1 and boolean allowDependencyInstall.")
;return n}export async function executeTarget(p,l,d,m,f,{prepare:w=!1,prepareOnly:u=!1,automatic:h=!1,resultFile:v}={}){
if(v&&(t.dirname(t.resolve(v))!==t.join(t.dirname(l),"temp","invocations")||!/^[a-f0-9]{32}\.json$/.test(t.basename(v))))throw new Error("Invalid invocation result path.")
;const g=r(d);return n(p,t.join(p,".project-config/managed/web-app-launch/cache"),m,f,async()=>{
const n=await settings(l)
;f("Checking environment","Validating Node/npm and exact project dependencies.",u?void 0:"prepare")
;let r=await g.inspect(p,m);if(!1===r.enabled)throw new Error(r.hints.join("\n"))
;if("unavailable"===r.verificationStatus)throw new Error("Implemented target; native verification unavailable. "+r.hints.join("; "))
;if(!r.ready){if(h){const e=i(d,r,n.allowDependencyInstall)
;if(e)throw new PreparationBlocked(e.reason.replaceAll("\n"," "))}
if(!w&&!u)throw new Error("Environment Preparation Required: "+r.hints.join("\n")+"\nChoose Prepare Environment.")
;r=await g.prepare(p,r,m,f,n.allowDependencyInstall)}
if(m.throwIfAborted(),!r.ready)throw new PreparationBlocked(r.hints.join("\n"));if(u)return{
verificationStatus:"environment-ready"};const j=await a(l);try{const i=await c(p,d),a=await g.build({root:p,
output:j.output,environment:r,signal:m,stage:f,config:n});if(m.throwIfAborted(),
"verified"!==a.verificationStatus||!/^[a-f0-9]{64}$/.test(a.integrity)||!/^[a-f0-9]{64}$/.test(a.inputs))throw new Error("Adapter did not return verified product evidence.")
;const s=await c(p,d)
;"1"===process.env.BUILDWEAVE_ACTIVITY&&f("Publishing native output","Retaining verified products and release evidence.","publish")
;const l=await o(j,d,a.integrity,a.inputs,{before:i,after:s});if(v){if(await e.mkdir(t.dirname(v),{recursive:!0}),
await e.realpath(t.dirname(v))!==t.dirname(v))throw new Error("Indirect invocation path.");const n=JSON.stringify({
schema:1,invocation:t.basename(v,".json"),result:t.join(l.location,"result.json")})+"\n";await e.writeFile(v+".tmp",n,{
flag:"wx"}),await e.rename(v+".tmp",v)}return l}catch(e){throw await s(j),e}},!0)}
