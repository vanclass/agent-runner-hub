import e from"node:fs/promises";import n from"node:path";import{createRequire as i}from"node:module"
;import{npmEntry as r,npm as o,lockMatches as s}from"./project.mjs";import{foundation as t}from"./foundation.mjs"
;const a="^20.19.0 || >=22.12.0",c=["--include=dev","--include=optional","--no-audit","--no-fund"]
;function p(e,n,i={},r){return{ready:!1,preparable:!1,hints:[n],requirements:[{id:e,
action:"web-foundation"===e?"selection":"external",message:n,values:i,diagnostic:r}]}}
export async function inspectEnvironment(d,u){const m=[];let g,f,w,v;try{g=await r(),w=i(g)("semver")}catch(e){
return u.throwIfAborted(),p("node-npm",e.message,{},e.message)}try{
f=JSON.parse(await e.readFile(n.join(d,"package.json"),"utf8"))}catch{
return p("package-json","Restore a valid, readable project package.json.",{root:d})}try{v=await t(d,{requireApplied:!0})
}catch(e){return p("web-foundation",e.message,{},e.message)}let j="vite"
;const h=f.engines?.npm?JSON.parse(await e.readFile(n.resolve(n.dirname(g),"../package.json"),"utf8")).version:null
;if(!w.satisfies(process.version,a)||f.engines?.node&&!w.satisfies(process.version,f.engines.node)){
const e=[a,f.engines?.node].filter(Boolean).join(" AND ")
;return p("node-version","Install compatible Node.js with npm; required: "+e+"; current: "+process.version,{node:e,
current:process.version})}
if(!/\bvite\s+build\b/.test(f.scripts?.build||""))return p("vite-build-script","Define npm run build with a browser Vite build that accepts --outDir. Preserve your package declarations.",{
root:d,script:"vite build"})
;if(f.engines?.npm&&!w.satisfies(h,f.engines.npm))return p("npm-version","Install npm satisfying "+f.engines.npm+".",{
npm:f.engines.npm});let b=!1;try{
b=0===await o(g,["ls","--all","--include=dev","--include=optional"],d,u,!0)&&await s(d,f)
;const r=i(n.join(d,"package.json"));for(const i of[j,"typescript"]){
const o=r.resolve(i+"/package.json"),s=await e.realpath(n.join(d,"node_modules",i));o.startsWith(s+n.sep)||(b=!1)
;const t=JSON.parse(await e.readFile(o,"utf8"))
;if(t.engines?.node&&!w.satisfies(process.version,t.engines.node))return p("node-version",i+" requires Node "+t.engines.node+"; install a compatible Node version.",{
node:t.engines.node,current:process.version})}}catch{u.throwIfAborted()}
b||m.push("Missing or incompatible project dependencies. Prepare Environment installs the declared npm dependencies, including development/optional packages.")
;return{ready:b,preparable:!b,hints:m,requirements:b?[]:[{id:"project-dependencies",action:"npm-frontend",message:m[0],
values:{root:d,command:"npm "+(await l(d)?"ci":"install")+" "+c.join(" ")}}],cli:g,packageJson:f}}
const l=i=>e.access(n.join(i,"package-lock.json")).then(()=>!0,()=>!1)
;export async function prepareEnvironment(i,r,s,t,a){if(r.ready)return r
;if(!r.preparable)throw new Error(r.hints.join("\n"))
;if(!a)throw new Error("Dependency installation is disabled. Enable allowDependencyInstall in local/settings.json, or prepare npm dependencies yourself.")
;t("Preparing environment","Installing declared npm dependencies; Ctrl+C cancels. Registry access and local write permission are required.")
;const p=await l(i),d=await e.readFile(n.join(i,"package.json")),u=p?await e.readFile(n.join(i,"package-lock.json")):null
;if(0!==await o(r.cli,[p?"ci":"install",...c],i,s))throw new Error("Preparation failed. Check npm output, registry access, filesystem permissions and package/lock consistency; retry Prepare Environment.")
;if(!d.equals(await e.readFile(n.join(i,"package.json")))||u&&!u.equals(await e.readFile(n.join(i,"package-lock.json"))))throw new Error("Preparation changed user dependency declarations or the existing lockfile. Review npm configuration before retrying.")
;const m=await inspectEnvironment(i,s)
;if(!m.ready)throw new Error("Preparation did not establish readiness: "+m.hints.join("\n"))
;return t("Environment ready","Continuing the selected Web build."),m}
