import e from"node:fs/promises";import r from"node:path";import{stageDesktop as o}from"./desktop.mjs";function t(e,r){
const o={...e}
;for(const[e,i]of Object.entries(r))null===i?delete o[e]:o[e]="object"!=typeof i||Array.isArray(i)?i:t(o[e]||{},i)
;return o}export async function stageBackend(i,n,{platform:a}){const s=r.join(i,"src-tauri"),c=[]
;if(await e.access(r.join(i,"Cargo.toml")).then(()=>!0,()=>!1))throw new Error("Custom Cargo workspace at the Web App root requires a staging integration; original workspace/lockfiles are preserved.")
;await async function o(t,i){await e.mkdir(i);for(const n of await e.readdir(t)){
if(t===s&&["target","gen"].includes(n))continue;const a=r.join(t,n),l=r.join(i,n),u=await e.lstat(a)
;if(u.isSymbolicLink())throw new Error("Custom native filesystem indirection requires a staging integration: "+a)
;if(u.isDirectory())await o(a,l);else{if(!u.isFile())throw new Error("Unsupported native input: "+a)
;await e.copyFile(a,l,e.constants.COPYFILE_EXCL),"Cargo.toml"===n&&c.push(l)}}}(s,n)
;let l,u=JSON.parse(await e.readFile(r.join(n,"tauri.conf.json"),"utf8"))
;if("windows"===a&&(l="tauri.windows.conf.json"),l){const o=r.join(n,l);try{
u=t(u,JSON.parse(await e.readFile(o,"utf8"))),await e.unlink(o)}catch(e){if("ENOENT"!==e.code)throw e}}
for(const e of["beforeDevCommand","beforeBuildCommand","beforeBundleCommand"])if(u.build?.[e])throw new Error("Custom Tauri "+e+" requires an explicit staging integration. Its source is preserved.")
;if(u.bundle?.externalBin?.length||u.bundle?.resources||"windows"===a&&u.bundle?.windows?.signCommand)throw new Error("Custom Tauri sidecars/resources/sign commands require a complete staging integration; native source is preserved.")
;for(const o of c){const t=await e.readFile(o,"utf8")
;for(const e of t.matchAll(/\b(?:path|build)\s*=\s*["']([^"']+)["']/g)){
const t=r.relative(n,r.resolve(r.dirname(o),e[1]))
;if(e[1].includes("\\")||".."===t||t.startsWith(".."+r.sep)||r.isAbsolute(t))throw new Error("External or escaped Cargo source paths require a staging integration; original dependencies/locks are preserved.")
}}return l&&(await o(i,n,u),await e.writeFile(r.join(n,"tauri.conf.json"),JSON.stringify(u,null,2)+"\n")),u}
export async function prepareCargo(o,t,i,n,a){const s={...o.developerEnvironment,CARGO_TARGET_DIR:i,...o.rustToolchain?{
RUSTUP_TOOLCHAIN:o.rustToolchain}:{}
},c=Object.keys(s).filter(e=>"path"===e.toLowerCase()),l=s[c[0]]??process.env.PATH??"",u=[o.cargo,o.rustc,o.rustup].filter(e=>e&&r.isAbsolute(e)).map(e=>r.dirname(e))
;for(const e of c)delete s[e];s.PATH=[...new Set(u),l].filter(Boolean).join(r.delimiter),
!1===o.allowDependencyInstall&&(s.CARGO_NET_OFFLINE="true")
;if(!await e.access(r.join(t,"Cargo.lock")).then(()=>!0,()=>!1)){
if(0!==(await a(o.cargo,["generate-lockfile","--manifest-path",r.join(t,"Cargo.toml")],t,n,{env:s,quiet:!1
})).code)throw new Error("Native lock resolution failed. Resolve Cargo access/dependencies; original project lockfiles are preserved.")
}return s}
