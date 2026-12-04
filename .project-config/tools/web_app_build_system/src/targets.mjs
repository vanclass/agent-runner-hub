import e from"node:fs/promises";import{runtimeSelection as t}from"./runtime-selection.mjs";const i=new Map
;function a(e){let i;return"Windows x64"===e&&(i=async()=>(await(import("./native/windows-tauri.mjs"))).tauriAdapter),{
async inspect(a,n){if(i)return(await i()).inspect(a,n);const r=await t(a,"Tauri2","Tauri 2");return r.enabled?{
enabled:!0,ready:!1,preparable:!1,verificationStatus:"unavailable",requirements:[{id:"build-host",action:"unavailable",
values:{host:e}}],hints:[e+" host required for this target."]}:{...r,ready:!1,preparable:!1}},
prepare:async(...e)=>(await i()).prepare(...e),build:async e=>(await i()).build(e)}}
i.set("windows-tauri",a("Windows x64"));export async function targetDefinitions(t){
return JSON.parse(await e.readFile(new URL("../targets.json",import.meta.url),"utf8"))}
export async function targetCatalog(e,t,{selected:a,allowInstall:r}={}){const o=await targetDefinitions(e)
;if(a&&!o.some(e=>e.id===a))throw new Error("Unknown build target: "+a);const s=[];let l=0;for(const u of o){
const o=i.get(u.adapter),c="implemented"===u.implementationStatus&&Boolean(o);if(a&&u.id!==a&&c){s.push({...u,
hostReadiness:"check-required",hints:[],preparable:!1});continue}const p=c?await o.inspect(e,t):{ready:!1,preparable:!1,
hints:u.requirements},d=c&&!1!==p.enabled;s.push({...u,
implementationStatus:c?d?"implemented":"selection-required":"not-implemented",
hostReadiness:c?d?"unavailable"===p.verificationStatus?"verification-unavailable":p.ready?"ready":"preparation-required":"selection-required":"unavailable",
selectionShortcut:d?String(++l):null,verificationStatus:p.verificationStatus||(c?"not-yet-verified":"unavailable"),
hints:p.hints,preparable:p.preparable,...a&&c&&!p.ready?{unresolvedRequirements:n(p,r)}:{},
...a&&d&&!p.ready&&"unavailable"!==p.verificationStatus?{preparationBlock:preparationBlock(u,p,r)}:{}})}return s}
function n(e,t){
const i=[...e.web?.requirements||[],...(e.requirements||[]).filter(t=>"frontend"!==t.id||!e.web?.requirements)],a=i.map(({id:e,guidanceId:t,action:i,message:a,values:n,diagnostic:r})=>({
id:e,guidanceId:t,message:a,values:n,diagnostic:r,
action:["external","selection","unavailable"].includes(i)?i:"automatic"}));if(!1===t){
for(const[e,t]of i.entries())"automatic"===a[e].action&&(t.manual||t.values?.command||["rustup-toolchain","rustup-target"].includes(t.action)?a[e].action="manual":a[e].action="policy")
;a.some(e=>"policy"===e.action)&&a.unshift({id:"dependency-install-disabled",action:"policy",instruction:!0})}const n={
selection:0,unavailable:0,external:0,policy:1};return a.sort((e,t)=>(n[e.action]??2)-(n[t.action]??2)),a}
export function preparationBlock(e,t,i){const a=t.requirements?.filter(e=>"external"===e.action)||[];return a.length?{
reason:a.map(e=>e.message||e.diagnostic).join("\n"),policySensitive:t.preparable
}:!t.web||t.web.ready||t.web.preparable?t.preparable?i?null:{
reason:"Enable dependency installation in Settings, or prepare the dependencies yourself.",policySensitive:!0}:{
reason:t.hints.join("\n")}:{reason:t.web.hints.join("\n")}}export function adapterFor(e){
if("selection-required"===e.implementationStatus)throw new Error(e.label+" is unavailable until runtime selection is applied. "+e.hints.join("; "))
;if("implemented"!==e.implementationStatus||!i.has(e.adapter))throw new Error(e.label+" is Not Implemented. Required: "+e.runtimeDependency+"; "+e.requirements.join("; "))
;return i.get(e.adapter)}
