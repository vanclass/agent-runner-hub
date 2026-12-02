import e from"node:fs/promises";import{runtimeEnabled as t}from"./runtime-selection.mjs";const i=new Map;function n(e){
let i;return"Windows x64"===e&&(i=async()=>(await(import("./native/windows-tauri.mjs"))).tauriAdapter),{
inspect:async(n,a)=>i?(await i()).inspect(n,a):await t(n,"Tauri2",!0)?{enabled:!0,ready:!1,preparable:!1,
verificationStatus:"unavailable",requirements:[{id:"build-host",action:"unavailable",values:{host:e}}],
hints:[e+" host required for this target."]}:{enabled:!1,ready:!1,preparable:!1,requirements:[{id:"runner-runtime-tool",
action:"selection",values:{runtime:"Tauri 2"}}],
hints:["Select Web App > Runtimes > Tauri 2 and Tools > Web App Build System, then Review/Apply in Project Settings."]},
prepare:async(...e)=>(await i()).prepare(...e),build:async e=>(await i()).build(e)}}
i.set("windows-tauri",n("Windows x64"));export async function targetDefinitions(t){
return JSON.parse(await e.readFile(new URL("../targets.json",import.meta.url),"utf8"))}
export async function targetCatalog(e,t,{selected:n,allowInstall:r}={}){const o=await targetDefinitions(e)
;if(n&&!o.some(e=>e.id===n))throw new Error("Unknown build target: "+n);const s=[];let l=0;for(const u of o){
const o=i.get(u.adapter),p="implemented"===u.implementationStatus&&Boolean(o);if(n&&u.id!==n&&p){s.push({...u,
hostReadiness:"check-required",hints:[],preparable:!1});continue}const c=p?await o.inspect(e,t):{ready:!1,preparable:!1,
hints:u.requirements},d=p&&!1!==c.enabled;s.push({...u,
implementationStatus:p?d?"implemented":"selection-required":"not-implemented",
hostReadiness:p?d?"unavailable"===c.verificationStatus?"verification-unavailable":c.ready?"ready":"preparation-required":"selection-required":"unavailable",
selectionShortcut:d?String(++l):null,verificationStatus:c.verificationStatus||(p?"not-yet-verified":"unavailable"),
hints:c.hints,preparable:c.preparable,...n&&p&&!c.ready?{unresolvedRequirements:a(c,r)}:{},
...n&&d&&!c.ready&&"unavailable"!==c.verificationStatus?{preparationBlock:preparationBlock(u,c,r)}:{}})}return s}
function a(e,t){
const i=[...e.web?.requirements||[],...(e.requirements||[]).filter(t=>"frontend"!==t.id||!e.web?.requirements)],n=i.map(({id:e,guidanceId:i,action:n,message:a,values:r,diagnostic:o})=>({
id:e,guidanceId:i,message:a,values:r,diagnostic:o,
action:"sdk-license-pending"===n||"sdk-tools-pending"===i?"pending":["external","selection","unavailable"].includes(n)?n:t&&"electron-prepare"===n?"prepare":"automatic"
}));if(!1===t){
for(const[e,t]of i.entries())"automatic"===n[e].action&&(t.manual||t.values?.command||"sdk-tools"===t.action&&t.values?.url||["rustup-toolchain","rustup-target"].includes(t.action)?n[e].action="manual":"sdk-package"===t.action?n[e].action="pending":n[e].action="policy")
;n.some(e=>"policy"===e.action)&&n.unshift({id:"dependency-install-disabled",action:"policy",instruction:!0})}const a={
selection:0,unavailable:0,external:0,policy:1};return n.sort((e,t)=>(a[e.action]??2)-(a[t.action]??2)),n}
export function preparationBlock(e,t,i){const n=t.requirements?.filter(e=>"external"===e.action)||[];return n.length?{
reason:n.map(e=>e.message||e.diagnostic).join("\n"),policySensitive:t.preparable
}:!t.web||t.web.ready||t.web.preparable?t.preparable?i?null:{
reason:"Enable dependency installation in Settings, or prepare the dependencies yourself.",policySensitive:!0}:{
reason:t.hints.join("\n")}:{reason:t.web.hints.join("\n")}}export function adapterFor(e){
if("selection-required"===e.implementationStatus)throw new Error(e.label+" is unavailable until runtime selection is applied. "+e.hints.join("; "))
;if("implemented"!==e.implementationStatus||!i.has(e.adapter))throw new Error(e.label+" is Not Implemented. Required: "+e.runtimeDependency+"; "+e.requirements.join("; "))
;return i.get(e.adapter)}
