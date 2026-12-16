import{settled as e}from"./command.mjs";import t from"node:fs/promises";import i from"node:path"
;import{createHash as r}from"node:crypto";import{npm as n}from"./project.mjs"
;import{verifyOutput as a}from"./output.mjs";import{inspectNative as o,prepareNative as s}from"./native/environment.mjs"
;import{command as c}from"./native/process.mjs";import{stageBackend as l,prepareCargo as d}from"./native/staging.mjs"
;const p=e=>r("sha256").update(e).digest("hex");export function desktopAdapter(r){return{inspect:(e,t)=>o(e,t,{
expectedPlatform:r.expectedPlatform}),prepare:s,
build:async function({root:o,output:s,environment:u,signal:m,stage:g,config:f}){const v=await(r.preflight?.({root:o,
config:f,signal:m,stage:g
})),w=u.targetTriple,h=await r.workspace(i.dirname(s)),b=i.join(h,"frontend"),y=i.join(h,"src-tauri"),k=i.join(h,"cargo")
;try{
if(g("Building native frontend","Running the existing TypeScript/Vite build into this execution’s staging directory; Ctrl+C cancels.","frontend"),
0!==await n(u.web.cli,["run","build","--","--outDir",b,"--emptyOutDir","--base","./"],o,m))throw new Error("The existing TypeScript/Vite frontend build failed. Earlier Web/native products remain intact.")
;await a(b);const e=await l(o,y,{platform:r.platform}),C=await t.readFile(i.join(y,"Cargo.lock")).catch(e=>{
if("ENOENT"===e.code)return null;throw e}),j=await d({...u,allowDependencyInstall:f?.allowDependencyInstall
},y,k,m,c),x=await c(u.cargo,["metadata","--no-deps","--format-version","1","--manifest-path",i.join(y,"Cargo.toml")],y,m,{
env:j})
;if(0!==x.code)throw new Error("Staged Cargo metadata failed: "+x.output+". Preserve custom workspaces/path dependencies and resolve their staging integration.")
;if(x.truncated)throw new Error("Cargo metadata exceeded the supported staged crate boundary; preserve the custom workspace and resolve its staging integration.")
;const E=JSON.parse(x.stdout)
;if(i.resolve(E.target_directory)!==k)throw new Error("Cargo output escaped the execution-specific target directory.")
;const T=E.packages.find(e=>i.resolve(e.manifest_path)===i.join(y,"Cargo.toml")),S=T?.dependencies?.filter(e=>"tauri"===e.name&&!e.kind)||[]
;if(!S.length||S.some(e=>!/^[~^=]?\s*2(?:\.(?:\d+|\*)){0,2}$/.test(e.req)))throw new Error("The native backend must explicitly declare compatible Tauri 2 dependencies. Resolve custom Cargo integration; original source and locks are preserved.")
;const N=T?.targets.filter(e=>e.kind.includes("bin"))||[],D=e.mainBinaryName||T?.default_run||(1===N.length?N[0].name:null)
;if(!D||!N.some(e=>e.name===D)||/[/\\]/.test(D))throw new Error("Native main binary identity is ambiguous. Set a compatible Cargo default-run/mainBinaryName before retrying.")
;const B=await r.packaging({root:o,backend:y,frontend:b,cargoOutput:k,environment:u,preflight:v,env:j,signal:m,stage:g})
;g("Packaging "+r.label,"Compiling "+w+" and native bundles in staging; Ctrl+C cancels.","package");const O={build:{
beforeDevCommand:null,beforeBuildCommand:null,beforeBundleCommand:null,frontendDist:B.frontendDist,devUrl:null},app:{},
bundle:B.bundle}
;if(0!==(await c(process.execPath,[u.cli,"build","--target",w,"--config",JSON.stringify(O),...B.args,"--","--locked"],y,m,{
env:B.env,quiet:!1,waitForTree:B.waitForTree,onSettlement:B.onSettlement
})).code)throw new Error("Tauri native compilation or packaging failed. Check the native tool output; original native source, lockfiles and earlier products are preserved.")
;const P=await t.readFile(i.join(y,"Cargo.lock"))
;if(C&&!C.equals(P))throw new Error("Tauri changed the staged copy of the existing Cargo.lock. Resolve its managed feature/dependency compatibility; the original lockfile is unchanged.")
;const F=i.join(k,w,"release"),q={target:r.id,targetTriple:w,identifier:e.identifier,productName:e.productName,
version:e.version,binary:D,nativeLock:p(P),versions:u.versions,guiVerificationStatus:"not-verified",
installerExecutionStatus:"not-executed"};return await B.verify(F,s,q,h),{verificationStatus:"verified",
nativeLock:q.nativeLock}}finally{e(m)&&await t.rm(h,{recursive:!0,force:!0})}}}}
