import e from"node:fs/promises";import t from"node:path";import{createHash as i}from"node:crypto"
;import{npm as r}from"./project.mjs";import{verifyOutput as n}from"./output.mjs"
;import{inspectNative as a,prepareNative as o}from"./native/environment.mjs"
;import{command as s}from"./native/process.mjs";import{stageBackend as c,prepareCargo as l}from"./native/staging.mjs"
;const d=e=>i("sha256").update(e).digest("hex");export function desktopAdapter(i){return{inspect:(e,t)=>a(e,t,{
expectedPlatform:i.expectedPlatform}),prepare:o,
build:async function({root:a,output:o,environment:u,signal:p,stage:g,config:m}){const f=await(i.preflight?.({root:a,
config:m,signal:p,stage:g
})),v=u.targetTriple,h=await i.workspace(t.dirname(o)),w=t.join(h,"frontend"),b=t.join(h,"src-tauri"),y=t.join(h,"cargo")
;try{
if(g("Building native frontend","Running the existing TypeScript/Vite build into this execution’s staging directory; Ctrl+C cancels.","frontend"),
0!==await r(u.web.cli,["run","build","--","--outDir",w,"--emptyOutDir","--base","./"],a,p))throw new Error("The existing TypeScript/Vite frontend build failed. Earlier Web/native products remain intact.")
;await n(w);const k=await c(a,b,{platform:i.platform}),C=await e.readFile(t.join(b,"Cargo.lock")).catch(e=>{
if("ENOENT"===e.code)return null;throw e}),j=await l({...u,allowDependencyInstall:m?.allowDependencyInstall
},b,y,p,s),x=await s(u.cargo,["metadata","--no-deps","--format-version","1","--manifest-path",t.join(b,"Cargo.toml")],b,p,{
env:j})
;if(0!==x.code)throw new Error("Staged Cargo metadata failed: "+x.output+". Preserve custom workspaces/path dependencies and resolve their staging integration.")
;if(x.truncated)throw new Error("Cargo metadata exceeded the supported staged crate boundary; preserve the custom workspace and resolve its staging integration.")
;const E=JSON.parse(x.stdout)
;if(t.resolve(E.target_directory)!==y)throw new Error("Cargo output escaped the execution-specific target directory.")
;const T=E.packages.find(e=>t.resolve(e.manifest_path)===t.join(b,"Cargo.toml")),N=T?.dependencies?.filter(e=>"tauri"===e.name&&!e.kind)||[]
;if(!N.length||N.some(e=>!/^[~^=]?\s*2(?:\.(?:\d+|\*)){0,2}$/.test(e.req)))throw new Error("The native backend must explicitly declare compatible Tauri 2 dependencies. Resolve custom Cargo integration; original source and locks are preserved.")
;const S=T?.targets.filter(e=>e.kind.includes("bin"))||[],D=k.mainBinaryName||T?.default_run||(1===S.length?S[0].name:null)
;if(!D||!S.some(e=>e.name===D)||/[/\\]/.test(D))throw new Error("Native main binary identity is ambiguous. Set a compatible Cargo default-run/mainBinaryName before retrying.")
;const B=await i.packaging({root:a,backend:b,frontend:w,cargoOutput:y,environment:u,preflight:f,env:j,signal:p,stage:g})
;g("Packaging "+i.label,"Compiling "+v+" and native bundles in staging; Ctrl+C cancels.","package");const O={build:{
beforeDevCommand:null,beforeBuildCommand:null,beforeBundleCommand:null,frontendDist:B.frontendDist,devUrl:null},app:{},
bundle:B.bundle}
;if(0!==(await s(process.execPath,[u.cli,"build","--target",v,"--config",JSON.stringify(O),...B.args,"--","--locked"],b,p,{
env:B.env,quiet:!1
})).code)throw new Error("Tauri native compilation or packaging failed. Check the native tool output; original native source, lockfiles and earlier products are preserved.")
;const P=await e.readFile(t.join(b,"Cargo.lock"))
;if(C&&!C.equals(P))throw new Error("Tauri changed the staged copy of the existing Cargo.lock. Resolve its managed feature/dependency compatibility; the original lockfile is unchanged.")
;const q=t.join(y,v,"release"),L={target:i.id,targetTriple:v,identifier:k.identifier,productName:k.productName,
version:k.version,binary:D,nativeLock:d(P),versions:u.versions,guiVerificationStatus:"not-verified",
installerExecutionStatus:"not-executed"};return{verificationStatus:"verified",integrity:await B.verify(q,o,L,h),
nativeLock:L.nativeLock}}finally{await e.rm(h,{recursive:!0,force:!0})}}}}
