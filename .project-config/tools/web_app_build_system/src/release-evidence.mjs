import e from"node:fs/promises";import t from"node:path";import{createHash as i}from"node:crypto"
;import{foundation as r,ASTRO as o}from"./foundation.mjs";const n=e=>i("sha256").update(e).digest("hex"),a={
"windows-tauri":"Tauri2"},s=e=>"string"==typeof e&&/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,159}$/.test(e)
;async function u(i,r){const o=t.join(i,r),a=await e.lstat(o)
;if(!a.isFile()||a.isSymbolicLink()||1!==a.nlink||await e.realpath(o)!==o)throw new Error("Release evidence requires plain project files.")
;const s=await e.readFile(o);return{value:JSON.parse(s.toString("utf8")),sha256:n(s)}}
export async function captureReleaseInputs(e,t){try{
const i=await u(e,".project-config/tools/web_app_build_system/release-binding.json"),n=await u(e,".project-config/components.json"),p=i.value,l=a[t.id],c=await r(e,{
requireApplied:!0});let d
;if(1!==p.schema||"web-app-build-system"!==p.producer||"WebApp"!==p.project_type||!s(p.project_id)||!l||1!==n.value.schema_version||"project_management"!==n.value.kind)throw new Error("Unbound project.")
;for(const[e,t]of[[n.value.desired,!1],[n.value.applied,!0]]){const i=e.components.filter(e=>"WebApp"===e.component_id)
;if(1!==i.length)throw new Error("Missing Web App selection.")
;const r=e=>(i[0].children||[]).filter(t=>t.group_id===e).flatMap(e=>t?[e.option_id]:e.options.map(e=>e.option_id)),n=r("Foundation")
;if(n.length&&(1!==n.length||n[0]!==c))throw new Error("Unsupported Foundation.");if(c===o){
if("browser"!==l||1!==n.length)throw new Error("Astro requires applied browser Foundation.")
;t&&(d=i[0].children.find(e=>"Foundation"===e.group_id).resource)}
if(1!==r("Tools").filter(e=>"WebAppBuildSystem"===e).length||"browser"!==l&&1!==r("Runtimes").filter(e=>e===l).length)throw new Error("Required Build System/runtime is not selected and applied.")
}
if(c===o&&("WebApp.AstroTS"!==d?.identity||!/^[a-f0-9]{64}$/.test(d.digest)))throw new Error("Applied Astro Foundation identity unavailable.")
;let f="package.json";"Tauri2"===l&&(f="src-tauri/tauri.conf.json");let w=await u(e,f);const h=w.value.version
;if(!s(h))throw new Error("Product version unavailable.");return{status:"verified",project:p,bindingSha256:i.sha256,
selectionSha256:n.sha256,selection:{foundation:c,runtime:l,buildSystem:!0},...c===o?{foundationResource:d}:{},
versionSource:{path:f,sha256:w.sha256,value:h},productVersion:h}}catch{return{status:"unavailable"}}}
async function p(i){const r=[],o=[];return await async function i(a,s=""){for(const u of(await e.readdir(a)).sort()){
const p=s+u,l=t.join(a,u),c=await e.lstat(l)
;if(c.isSymbolicLink()||await e.realpath(l)!==l)throw new Error("Indirect release product.")
;if(c.isDirectory())o.push(p),await i(l,p+"/");else{
if(!c.isFile()||1!==c.nlink)throw new Error("Unsupported release product.");{const t=await e.readFile(l);r.push({path:p,
size:t.length,sha256:n(t)})}}}}(i),{files:r,directories:o}}export async function writeReleaseEvidence(i,r,o,a){const s={
schema:1,producer:"web-app-build-system",executionId:r.id,target:r.target,resultSha256:n(o),status:"unavailable"}
;let l=s;if("verified"===a?.before.status&&JSON.stringify(a.before)===JSON.stringify(a.after))try{
const{status:e,...t}=a.before,o="web"===r.target?null:await u(i.output,"products.json")
;o&&o.value.version!==t.productVersion||(l={...s,...t,status:"verified",nativeStatus:"success",product:"app",
sourceKind:"web-app-inputs-sha256-v1",sourceId:"web-app-inputs-sha256:"+r.inputs,inputs:r.inputs,integrity:r.integrity,
productsSha256:o?.sha256||null,...await p(i.output)})}catch{l=s}
await e.writeFile(t.join(i.staging,"release-evidence.json"),JSON.stringify(l,null,2)+"\n",{flag:"wx"})}
