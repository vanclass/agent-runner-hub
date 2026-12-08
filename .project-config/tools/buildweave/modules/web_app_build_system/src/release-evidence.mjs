import e from"node:fs/promises";import t from"node:path";import{createHash as i}from"node:crypto"
;import{buildTool as r}from"./project.mjs";import{foundation as n}from"./foundation.mjs"
;const o=e=>i("sha256").update(e).digest("hex"),a={"windows-tauri":"Tauri2"
},s=e=>"string"==typeof e&&/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,159}$/.test(e);async function u(i,r){
const n=t.join(i,r),a=await e.lstat(n)
;if(!a.isFile()||a.isSymbolicLink()||1!==a.nlink||await e.realpath(n)!==n)throw new Error("Release evidence requires plain project files.")
;const s=await e.readFile(n);return{value:JSON.parse(s.toString("utf8")),sha256:o(s)}}
export async function captureReleaseInputs(e,t){try{
const i=await u(e,r+"/release-binding.json"),o=await u(e,r+"/targets.json"),c=await u(e,".project-config/components.json"),p=i.value,d=a[t.id],l=await n(e,{
requireApplied:!0})
;if(1!==p.schema||"web-app-build-system"!==p.producer||"WebApp"!==p.project_type||!s(p.project_id)||!d||1!==o.value.filter(e=>e.id===t.id).length||1!==c.value.schema_version||"project_management"!==c.value.kind)throw new Error("Unbound project.")
;for(const[e,t]of[[c.value.desired,!1],[c.value.applied,!0]]){const i=e.components.filter(e=>"WebApp"===e.component_id)
;if(1!==i.length)throw new Error("Missing Web App selection.")
;const r=e=>(i[0].children||[]).filter(t=>t.group_id===e).flatMap(e=>t?[e.option_id]:e.options.map(e=>e.option_id)),n=r("Foundation")
;if(n.length&&(1!==n.length||n[0]!==l))throw new Error("Unsupported Foundation.")
;if("browser"!==d&&1!==r("Runtimes").filter(e=>e===d).length)throw new Error("Required runtime is not selected and applied.")
}let w="package.json";"Tauri2"===d&&(w="src-tauri/tauri.conf.json");let f=await u(e,w);const h={
"windows-tauri":"src-tauri/tauri.windows.conf.json"},m=h[t.id];if(m){const t=await u(e,m).catch(e=>{
if("ENOENT"===e.code)return null;throw e});t&&Object.hasOwn(t.value,"version")&&(f=t,w=m)}const g=f.value.version
;if(!s(g))throw new Error("Product version unavailable.");return{status:"verified",project:p,bindingSha256:i.sha256,
selectionSha256:c.sha256,selection:{foundation:l,runtime:d,buildSystem:!0},versionSource:{path:w,sha256:f.sha256,value:g
},productVersion:g}}catch{return{status:"unavailable"}}}export async function productInventory(r,n){
if(await e.realpath(r)!==r)throw new Error("Indirect staged product directory.");const a=[],s=[],u=i("sha256")
;return await async function i(r,c=""){for(const p of(await e.readdir(r)).sort()){n?.throwIfAborted()
;const d=c+p,l=t.join(r,p),w=await e.lstat(l);if(w.isSymbolicLink())throw new Error("Indirect release product.")
;if(w.isDirectory())s.push(d),await i(l,d+"/");else{
if(!w.isFile()||1!==w.nlink)throw new Error("Unsupported release product.");{const t=await e.readFile(l,{signal:n})
;u.update(JSON.stringify([d,t.length])),u.update(t),a.push({path:d,size:t.length,sha256:o(t)})}}}}(r),{files:a,
directories:s,integrity:u.digest("hex")}}export async function writeReleaseEvidence(i,r,n,a,s){const c={schema:1,
producer:"web-app-build-system",executionId:r.id,target:r.target,resultSha256:o(n),status:"unavailable"};let p=c
;if("verified"===a?.status)try{const{status:e,...t}=a,n="web"===r.target?null:await u(i.output,"products.json")
;if(!n||n.value.version===t.productVersion){const e="immediate"===r.build_method?{sourceKind:"web-app-live-build-v1",
sourceId:"web-app-live-build:"+r.id}:{sourceKind:"web-app-inputs-sha256-v1",sourceId:"web-app-inputs-sha256:"+r.inputs,
inputs:r.inputs};p={...c,...t,status:"verified",nativeStatus:"success",product:"app",...e,integrity:r.integrity,
productsSha256:n?.sha256||null,files:s.files,directories:s.directories}}}catch{p=c}
await e.writeFile(t.join(i.staging,"release-evidence.json"),JSON.stringify(p,null,2)+"\n",{flag:"wx"})}
