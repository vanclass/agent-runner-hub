import t from"node:fs/promises";import e from"node:path";import{createHash as i}from"node:crypto"
;import{buildTool as r}from"./project.mjs";import{foundation as n}from"./foundation.mjs"
;const a=t=>i("sha256").update(t).digest("hex"),o={"windows-tauri":"Tauri2"
},s=t=>"string"==typeof t&&/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,159}$/.test(t);async function u(i,r){
const n=e.join(i,r),o=await t.lstat(n)
;if(!o.isFile()||o.isSymbolicLink()||1!==o.nlink||await t.realpath(n)!==n)throw new Error("Release evidence requires plain project files.")
;const s=await t.readFile(n);return{value:JSON.parse(s.toString("utf8")),sha256:a(s)}}
export async function captureReleaseInputs(t,e){try{
const i=await u(t,r+"/release-binding.json"),a=await u(t,r+"/targets.json"),c=await u(t,".project-config/components.json"),p=i.value,l=o[e.id],d=await n(t,{
requireApplied:!0})
;if(1!==p.schema||"web-app-build-system"!==p.producer||"WebApp"!==p.project_type||!s(p.project_id)||!l||1!==a.value.filter(t=>t.id===e.id).length||1!==c.value.schema_version||"project_management"!==c.value.kind)throw new Error("Unbound project.")
;for(const[t,e]of[[c.value.desired,!1],[c.value.applied,!0]]){const i=t.components.filter(t=>"WebApp"===t.component_id)
;if(1!==i.length)throw new Error("Missing Web App selection.")
;const r=t=>(i[0].children||[]).filter(e=>e.group_id===t).flatMap(t=>e?[t.option_id]:t.options.map(t=>t.option_id)),n=r("Foundation")
;if(n.length&&(1!==n.length||n[0]!==d))throw new Error("Unsupported Foundation.")
;if("browser"!==l&&1!==r("Runtimes").filter(t=>t===l).length)throw new Error("Required runtime is not selected and applied.")
}let w="package.json";"Tauri2"===l&&(w="src-tauri/tauri.conf.json");let f=await u(t,w);const h={
"windows-tauri":"src-tauri/tauri.windows.conf.json"},g=h[e.id];if(g){const e=await u(t,g).catch(t=>{
if("ENOENT"===t.code)return null;throw t});e&&Object.hasOwn(e.value,"version")&&(f=e,w=g)}const m=f.value.version
;if(!s(m))throw new Error("Product version unavailable.");return{status:"verified",project:p,bindingSha256:i.sha256,
selectionSha256:c.sha256,selection:{foundation:d,runtime:l,buildSystem:!0},versionSource:{path:w,sha256:f.sha256,value:m
},productVersion:m}}catch{return{status:"unavailable"}}}export async function productInventory(r,n){
if(await t.realpath(r)!==r)throw new Error("Indirect staged product directory.");const o=[],s=[],u=i("sha256")
;return await async function i(r,c=""){for(const p of(await t.readdir(r)).sort()){n?.throwIfAborted()
;const l=c+p,d=e.join(r,p),w=await t.lstat(d)
;if(w.isSymbolicLink()||await t.realpath(d)!==d)throw new Error("Indirect release product.")
;if(w.isDirectory())s.push(l),await i(d,l+"/");else{
if(!w.isFile()||1!==w.nlink)throw new Error("Unsupported release product.");{const e=await t.readFile(d,{signal:n})
;u.update(JSON.stringify([l,e.length])),u.update(e),o.push({path:l,size:e.length,sha256:a(e)})}}}}(r),{files:o,
directories:s,integrity:u.digest("hex")}}export async function writeReleaseEvidence(i,r,n,o,s){const c={schema:1,
producer:"web-app-build-system",executionId:r.id,target:r.target,resultSha256:a(n),status:"unavailable"};let p=c
;if("verified"===o?.status)try{const{status:t,...e}=o,n="web"===r.target?null:await u(i.output,"products.json")
;n&&n.value.version!==e.productVersion||(p={...c,...e,status:"verified",nativeStatus:"success",product:"app",
sourceKind:"web-app-inputs-sha256-v1",sourceId:"web-app-inputs-sha256:"+r.inputs,inputs:r.inputs,integrity:r.integrity,
productsSha256:n?.sha256||null,files:s.files,directories:s.directories})}catch{p=c}
await t.writeFile(e.join(i.staging,"release-evidence.json"),JSON.stringify(p,null,2)+"\n",{flag:"wx"})}
