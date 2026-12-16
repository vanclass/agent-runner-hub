import e from"node:fs/promises";import{joinCommands as t}from"./command.mjs"
;import{runtimeSelection as i}from"./runtime-selection.mjs";const a=new Map;function n(e){let t
;return"Windows x64"===e&&(t=async()=>(await(import("./native/windows-tauri.mjs"))).tauriAdapter),{async inspect(a,n){
if(t)return(await t()).inspect(a,n);const r=await i(a,"Tauri2","Tauri 2");return r.enabled?{enabled:!0,ready:!1,
preparable:!1,verificationStatus:"unavailable",requirements:[{id:"build-host",action:"unavailable",values:{host:e}}],
hints:[e+" host required for this target."]}:{...r,ready:!1,preparable:!1}},
prepare:async(...e)=>(await t()).prepare(...e),build:async e=>(await t()).build(e)}}
a.set("windows-tauri",n("Windows x64"));export async function targetDefinitions(t){
return JSON.parse(await e.readFile(new URL("../targets.json",import.meta.url),"utf8"))}
export async function targetCatalog(e,i,{selected:n,allowInstall:o}={}){const s=await targetDefinitions(e)
;if(n&&!s.some(e=>e.id===n))throw new Error("Unknown build target: "+n);const l=[];let u=0;for(const c of s){
const s=a.get(c.adapter),p="implemented"===c.implementationStatus&&Boolean(s);if(n&&c.id!==n&&p){l.push({...c,
hostReadiness:"check-required",hints:[],preparable:!1});continue}const d=p?await s.inspect(e,i):{ready:!1,preparable:!1,
hints:c.requirements};await t(i),i.throwIfAborted();const m=p&&!1!==d.enabled;l.push({...c,
implementationStatus:p?m?"implemented":"selection-required":"not-implemented",
hostReadiness:p?m?"unavailable"===d.verificationStatus?"verification-unavailable":d.ready?"ready":"preparation-required":"selection-required":"unavailable",
selectionShortcut:m?String(++u):null,verificationStatus:d.verificationStatus||(p?"not-yet-verified":"unavailable"),
hints:d.hints,preparable:d.preparable,...n&&p&&!d.ready?{unresolvedRequirements:r(d,o)}:{},
...n&&m&&!d.ready&&"unavailable"!==d.verificationStatus?{preparationBlock:preparationBlock(c,d,o)}:{}})}return l}
function r(e,t){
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
;if("implemented"!==e.implementationStatus||!a.has(e.adapter))throw new Error(e.label+" is Not Implemented. Required: "+e.runtimeDependency+"; "+e.requirements.join("; "))
;return a.get(e.adapter)}
