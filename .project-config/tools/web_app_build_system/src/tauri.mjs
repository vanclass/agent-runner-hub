import e from"node:fs/promises";import t from"node:path";import{createHash as i}from"node:crypto"
;import{configuration as r,inputs as n,npm as a,treeHash as o}from"./project.mjs"
;import{verifyOutput as s}from"./output.mjs";import{inspectNative as l,prepareNative as c}from"./native/environment.mjs"
;import{command as d}from"./native/process.mjs";import{stageBackend as u,prepareCargo as p}from"./native/staging.mjs"
;const g=e=>i("sha256").update(e).digest("hex");async function f(e,t,i){return g(JSON.stringify({
frontend:await n(e,t.output,t.excludeTestResults),cli:await o(i.cliRoot),nsis:i.nsis?await o(i.nsis.folder):null,
versions:i.versions}))}export function desktopAdapter(i){const n=(e,t)=>l(e,t,{buildSystem:!0,
expectedPlatform:i.expectedPlatform});return{inspect:n,prepare:c,
build:async function({root:o,output:l,environment:c,signal:m,stage:v,config:w}){const h=await(i.preflight?.({root:o,
config:w,signal:m,stage:v
})),y=c.targetTriple,b=await r(o),k=await f(o,b,c),C=await i.workspace(t.dirname(l)),j=t.join(C,"frontend"),x=t.join(C,"src-tauri"),E=t.join(C,"cargo")
;try{
v("Building native frontend","Running the existing TypeScript/Vite build into this execution’s staging directory; Ctrl+C cancels.","frontend")
;const r=t.relative(o,j).split(t.sep).join("/")
;if(0!==await a(c.web.cli,["run","build","--","--outDir",r,"--emptyOutDir","--base","./"],o,m))throw new Error("The existing TypeScript/Vite frontend build failed. Earlier Web/native products remain intact.")
;await s(j);const N=await u(o,x,{platform:i.platform}),S=await e.readFile(t.join(x,"Cargo.lock")).catch(e=>{
if("ENOENT"===e.code)return null;throw e}),T=await p({...c,allowDependencyInstall:w?.allowDependencyInstall
},x,E,m,d),D=await d(c.cargo,["metadata","--no-deps","--format-version","1","--manifest-path",t.join(x,"Cargo.toml")],x,m,{
env:T})
;if(0!==D.code)throw new Error("Staged Cargo metadata failed: "+D.output+". Preserve custom workspaces/path dependencies and resolve their staging integration.")
;if(D.truncated)throw new Error("Cargo metadata exceeded the supported staged crate boundary; preserve the custom workspace and resolve its staging integration.")
;const R=JSON.parse(D.stdout)
;if(t.resolve(R.target_directory)!==E)throw new Error("Cargo output escaped the execution-specific target directory.")
;const O=R.packages.find(e=>t.resolve(e.manifest_path)===t.join(x,"Cargo.toml")),q=O?.dependencies?.filter(e=>"tauri"===e.name&&!e.kind)||[]
;if(!q.length||q.some(e=>!/^[~^=]?\s*2(?:\.(?:\d+|\*)){0,2}$/.test(e.req)))throw new Error("The native backend must explicitly declare compatible Tauri 2 dependencies. Resolve custom Cargo integration; original source and locks are preserved.")
;const B=O?.targets.filter(e=>e.kind.includes("bin"))||[],P=N.mainBinaryName||O?.default_run||(1===B.length?B[0].name:null)
;if(!P||!B.some(e=>e.name===P)||/[/\\]/.test(P))throw new Error("Native main binary identity is ambiguous. Set a compatible Cargo default-run/mainBinaryName before retrying.")
;const J=await i.packaging({root:o,backend:x,frontend:j,cargoOutput:E,environment:c,preflight:h,env:T,signal:m,stage:v})
;v("Packaging "+i.label,"Compiling "+y+" and native bundles in staging; Ctrl+C cancels.","package");const V={build:{
beforeDevCommand:null,beforeBuildCommand:null,beforeBundleCommand:null,frontendDist:J.frontendDist,devUrl:null},app:{},
bundle:J.bundle}
;if(0!==(await d(process.execPath,[c.cli,"build","--target",y,"--config",JSON.stringify(V),...J.args,"--","--locked"],x,m,{
env:J.env,quiet:!1
})).code)throw new Error("Tauri native compilation or packaging failed. Check the native tool output; original native source, lockfiles and earlier products are preserved.")
;const _=await e.readFile(t.join(x,"Cargo.lock"))
;if(S&&!S.equals(_))throw new Error("Tauri changed the staged copy of the existing Cargo.lock. Resolve its managed feature/dependency compatibility; the original lockfile is unchanged.")
;const F=t.join(E,y,"release"),I={target:i.id,targetTriple:y,identifier:N.identifier,productName:N.productName,
version:N.version,binary:P,nativeLock:g(_),versions:c.versions,guiVerificationStatus:"not-verified",
installerExecutionStatus:"not-executed"},A=await J.verify(F,l,I,C),L=await n(o,m)
;if(!L.ready)throw new Error("Native prerequisites became unavailable during packaging: "+L.hints.join("; ")+". Retry after resolving these prerequisites; earlier results are preserved.")
;if(await f(o,b,L)!==k)throw new Error("Checkout source or native/frontend dependencies changed during packaging. Retry with stable inputs; earlier results are preserved.")
;return{verificationStatus:"verified",integrity:A,inputs:g(k+"\0"+g(_))}}finally{await e.rm(C,{recursive:!0,force:!0})}}
}}
