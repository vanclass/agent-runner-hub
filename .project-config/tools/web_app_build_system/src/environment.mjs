import e from"node:fs/promises";import n from"node:path";import{createRequire as i}from"node:module"
;import{npmEntry as r,npm as t,lockMatches as o}from"./project.mjs"
;import{foundation as s,ASTRO as a}from"./foundation.mjs"
;const c="^20.19.0 || >=22.12.0",p=["--include=dev","--include=optional","--no-audit","--no-fund"]
;function d(e,n,i={},r){return{ready:!1,preparable:!1,hints:[n],requirements:[{id:e,
action:"web-foundation"===e?"selection":"external",message:n,values:i,diagnostic:r}]}}
export async function inspectEnvironment(a,m){const u=[];let g,f,w,h;try{g=await r(),w=i(g)("semver")
;if(0!==await t(g,["--version"],a,m,!0))throw new Error("npm could not start. Repair the Node/npm installation.")
}catch(e){return m.throwIfAborted(),d("node-npm",e.message,{},e.message)}try{
f=JSON.parse(await e.readFile(n.join(a,"package.json"),"utf8"))}catch(e){
return d("package-json","Restore a valid project package.json: "+e.message,{root:a},e.message)}try{h=await s(a,{
requireApplied:!0})}catch(e){return d("web-foundation",e.message,{},e.message)}let v="vite"
;if(!w.satisfies(process.version,c)||f.engines?.node&&!w.satisfies(process.version,f.engines.node)){
const e=[c,f.engines?.node].filter(Boolean).join(" AND ")
;return d("node-version","Install compatible Node.js with npm; required: "+e+"; current: "+process.version,{node:e,
current:process.version})}
if(!/\bvite\s+build\b/.test(f.scripts?.build||""))return d("vite-build-script","Define npm run build with a browser Vite build that accepts --outDir. Preserve your package declarations.",{
root:a,script:"vite build"});if(f.engines?.npm){
const{spawnSync:e}=await(import("node:child_process")),n=e(process.execPath,[g,"--version"],{encoding:"utf8",
windowsHide:!0})
;if(0!==n.status||!w.satisfies(n.stdout.trim(),f.engines.npm))return d("npm-version","Install npm satisfying "+f.engines.npm+".",{
npm:f.engines.npm})}let j=!1;try{
j=0===await t(g,["ls","--all","--include=dev","--include=optional"],a,m,!0)&&await o(a,f)
;const r=i(n.join(a,"package.json"));for(const i of[v,"typescript"]){
const t=r.resolve(i+"/package.json"),o=await e.realpath(n.join(a,"node_modules",i));t.startsWith(o+n.sep)||(j=!1)
;const s=JSON.parse(await e.readFile(t,"utf8"))
;if(s.engines?.node&&!w.satisfies(process.version,s.engines.node))return d("node-version",i+" requires Node "+s.engines.node+"; install a compatible Node version.",{
node:s.engines.node,current:process.version})}}catch{m.throwIfAborted()}
j||u.push("Missing or incompatible project dependencies. Prepare Environment installs the declared npm dependencies, including development/optional packages.")
;return{ready:j,preparable:!j,hints:u,requirements:j?[]:[{id:"project-dependencies",action:"npm-frontend",message:u[0],
values:{root:a,command:"npm "+(await l(a)?"ci":"install")+" "+p.join(" ")}}],cli:g,packageJson:f}}
const l=i=>e.access(n.join(i,"package-lock.json")).then(()=>!0,()=>!1)
;export async function prepareEnvironment(i,r,o,s,a){if(r.ready)return r
;if(!r.preparable)throw new Error(r.hints.join("\n"))
;if(!a)throw new Error("Dependency installation is disabled. Enable allowDependencyInstall in local/settings.json, or prepare npm dependencies yourself.")
;s("Preparing environment","Installing declared npm dependencies; Ctrl+C cancels. Registry access and local write permission are required.")
;const c=await l(i),d=await e.readFile(n.join(i,"package.json")),m=c?await e.readFile(n.join(i,"package-lock.json")):null
;if(0!==await t(r.cli,[c?"ci":"install",...p],i,o))throw new Error("Preparation failed. Check npm output, registry access, filesystem permissions and package/lock consistency; retry Prepare Environment.")
;if(!d.equals(await e.readFile(n.join(i,"package.json")))||m&&!m.equals(await e.readFile(n.join(i,"package-lock.json"))))throw new Error("Preparation changed user dependency declarations or the existing lockfile. Review npm configuration before retrying.")
;const u=await inspectEnvironment(i,o)
;if(!u.ready)throw new Error("Preparation did not establish readiness: "+u.hints.join("\n"))
;return s("Environment ready","Continuing the selected Web build."),u}
