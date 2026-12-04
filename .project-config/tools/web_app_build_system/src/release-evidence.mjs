import e from"node:fs/promises";import t from"node:path";import{createHash as i}from"node:crypto"
;import{foundation as r}from"./foundation.mjs";const n=e=>i("sha256").update(e).digest("hex"),o={
"windows-tauri":"Tauri2"},a=e=>"string"==typeof e&&/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,159}$/.test(e)
;async function s(i,r){const o=t.join(i,r),a=await e.lstat(o)
;if(!a.isFile()||a.isSymbolicLink()||1!==a.nlink||await e.realpath(o)!==o)throw new Error("Release evidence requires plain project files.")
;const s=await e.readFile(o);return{value:JSON.parse(s.toString("utf8")),sha256:n(s)}}
export async function captureReleaseInputs(e,t){try{
const i=await s(e,".project-config/tools/web_app_build_system/release-binding.json"),n=await s(e,".project-config/components.json"),u=i.value,c=o[t.id],p=await r(e,{
requireApplied:!0})
;if(1!==u.schema||"web-app-build-system"!==u.producer||"WebApp"!==u.project_type||!a(u.project_id)||!c||1!==n.value.schema_version||"project_management"!==n.value.kind)throw new Error("Unbound project.")
;for(const[e,t]of[[n.value.desired,!1],[n.value.applied,!0]]){const i=e.components.filter(e=>"WebApp"===e.component_id)
;if(1!==i.length)throw new Error("Missing Web App selection.")
;const r=e=>(i[0].children||[]).filter(t=>t.group_id===e).flatMap(e=>t?[e.option_id]:e.options.map(e=>e.option_id)),n=r("Foundation")
;if(n.length&&(1!==n.length||n[0]!==p))throw new Error("Unsupported Foundation.")
;if("browser"!==c&&1!==r("Runtimes").filter(e=>e===c).length)throw new Error("Required runtime is not selected and applied.")
}let l="package.json";"Tauri2"===c&&(l="src-tauri/tauri.conf.json");let d=await s(e,l);const w={
"windows-tauri":"src-tauri/tauri.windows.conf.json"},f=w[t.id];if(f){const t=await s(e,f).catch(e=>{
if("ENOENT"===e.code)return null;throw e});t&&Object.hasOwn(t.value,"version")&&(d=t,l=f)}const h=d.value.version
;if(!a(h))throw new Error("Product version unavailable.");return{status:"verified",project:u,bindingSha256:i.sha256,
selectionSha256:n.sha256,selection:{foundation:p,runtime:c,buildSystem:!0},versionSource:{path:l,sha256:d.sha256,value:h
},productVersion:h}}catch{return{status:"unavailable"}}}export async function productInventory(r,o){
if(await e.realpath(r)!==r)throw new Error("Indirect staged product directory.");const a=[],s=[],u=i("sha256")
;return await async function i(r,c=""){for(const p of(await e.readdir(r)).sort()){o?.throwIfAborted()
;const l=c+p,d=t.join(r,p),w=await e.lstat(d)
;if(w.isSymbolicLink()||await e.realpath(d)!==d)throw new Error("Indirect release product.")
;if(w.isDirectory())s.push(l),await i(d,l+"/");else{
if(!w.isFile()||1!==w.nlink)throw new Error("Unsupported release product.");{const t=await e.readFile(d,{signal:o})
;u.update(JSON.stringify([l,t.length])),u.update(t),a.push({path:l,size:t.length,sha256:n(t)})}}}}(r),{files:a,
directories:s,integrity:u.digest("hex")}}export async function writeReleaseEvidence(i,r,o,a,u){const c={schema:1,
producer:"web-app-build-system",executionId:r.id,target:r.target,resultSha256:n(o),status:"unavailable"};let p=c
;if("verified"===a?.status)try{const{status:e,...t}=a,n="web"===r.target?null:await s(i.output,"products.json")
;n&&n.value.version!==t.productVersion||(p={...c,...t,status:"verified",nativeStatus:"success",product:"app",
sourceKind:"web-app-inputs-sha256-v1",sourceId:"web-app-inputs-sha256:"+r.inputs,inputs:r.inputs,integrity:r.integrity,
productsSha256:n?.sha256||null,files:u.files,directories:u.directories})}catch{p=c}
await e.writeFile(t.join(i.staging,"release-evidence.json"),JSON.stringify(p,null,2)+"\n",{flag:"wx"})}
