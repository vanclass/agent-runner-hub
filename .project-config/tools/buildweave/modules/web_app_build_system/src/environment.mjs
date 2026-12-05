import e from"node:fs/promises";import n from"node:path";import{createRequire as i}from"node:module"
;import{npmEntry as r,npm as t,lockMatches as o}from"./project.mjs";import{foundation as s}from"./foundation.mjs"
;const a="^20.19.0 || >=22.12.0",c=["--include=dev","--include=optional","--no-audit","--no-fund"]
;function p(e,n,i={},r){return{ready:!1,preparable:!1,hints:[n],requirements:[{id:e,
action:"web-foundation"===e?"selection":"external",message:n,values:i,diagnostic:r}]}}
export async function inspectEnvironment(l,u){const m=[];let f,g,w,h;try{f=await r(),w=i(f)("semver")
;if(0!==await t(f,["--version"],l,u,!0))throw new Error("npm could not start. Repair the Node/npm installation.")
}catch(e){return u.throwIfAborted(),p("node-npm",e.message,{},e.message)}try{
g=JSON.parse(await e.readFile(n.join(l,"package.json"),"utf8"))}catch{
return p("package-json","Restore a valid, readable project package.json.",{root:l})}try{h=await s(l,{requireApplied:!0})
}catch(e){return p("web-foundation",e.message,{},e.message)}let v="vite"
;if(!w.satisfies(process.version,a)||g.engines?.node&&!w.satisfies(process.version,g.engines.node)){
const e=[a,g.engines?.node].filter(Boolean).join(" AND ")
;return p("node-version","Install compatible Node.js with npm; required: "+e+"; current: "+process.version,{node:e,
current:process.version})}
if(!/\bvite\s+build\b/.test(g.scripts?.build||""))return p("vite-build-script","Define npm run build with a browser Vite build that accepts --outDir. Preserve your package declarations.",{
root:l,script:"vite build"});if(g.engines?.npm){
const{spawnSync:e}=await(import("node:child_process")),n=e(process.execPath,[f,"--version"],{encoding:"utf8",
windowsHide:!0})
;if(0!==n.status||!w.satisfies(n.stdout.trim(),g.engines.npm))return p("npm-version","Install npm satisfying "+g.engines.npm+".",{
npm:g.engines.npm})}let j=!1;try{
j=0===await t(f,["ls","--all","--include=dev","--include=optional"],l,u,!0)&&await o(l,g)
;const r=i(n.join(l,"package.json"));for(const i of[v,"typescript"]){
const t=r.resolve(i+"/package.json"),o=await e.realpath(n.join(l,"node_modules",i));t.startsWith(o+n.sep)||(j=!1)
;const s=JSON.parse(await e.readFile(t,"utf8"))
;if(s.engines?.node&&!w.satisfies(process.version,s.engines.node))return p("node-version",i+" requires Node "+s.engines.node+"; install a compatible Node version.",{
node:s.engines.node,current:process.version})}}catch{u.throwIfAborted()}
j||m.push("Missing or incompatible project dependencies. Prepare Environment installs the declared npm dependencies, including development/optional packages.")
;return{ready:j,preparable:!j,hints:m,requirements:j?[]:[{id:"project-dependencies",action:"npm-frontend",message:m[0],
values:{root:l,command:"npm "+(await d(l)?"ci":"install")+" "+c.join(" ")}}],cli:f,packageJson:g}}
const d=i=>e.access(n.join(i,"package-lock.json")).then(()=>!0,()=>!1)
;export async function prepareEnvironment(i,r,o,s,a){if(r.ready)return r
;if(!r.preparable)throw new Error(r.hints.join("\n"))
;if(!a)throw new Error("Dependency installation is disabled. Enable allowDependencyInstall in local/settings.json, or prepare npm dependencies yourself.")
;s("Preparing environment","Installing declared npm dependencies; Ctrl+C cancels. Registry access and local write permission are required.")
;const p=await d(i),l=await e.readFile(n.join(i,"package.json")),u=p?await e.readFile(n.join(i,"package-lock.json")):null
;if(0!==await t(r.cli,[p?"ci":"install",...c],i,o))throw new Error("Preparation failed. Check npm output, registry access, filesystem permissions and package/lock consistency; retry Prepare Environment.")
;if(!l.equals(await e.readFile(n.join(i,"package.json")))||u&&!u.equals(await e.readFile(n.join(i,"package-lock.json"))))throw new Error("Preparation changed user dependency declarations or the existing lockfile. Review npm configuration before retrying.")
;const m=await inspectEnvironment(i,o)
;if(!m.ready)throw new Error("Preparation did not establish readiness: "+m.hints.join("\n"))
;return s("Environment ready","Continuing the selected Web build."),m}
