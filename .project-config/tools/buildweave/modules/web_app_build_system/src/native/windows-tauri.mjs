import i from"node:fs/promises";import n from"node:os";import t from"node:path"
;import{desktopAdapter as e}from"../tauri.mjs";import{copyNsis as s}from"./nsis.mjs"
;import{verifyProducts as r}from"./products.mjs"
;import{resolveSigning as a,signingOverride as o,signProducts as c}from"../signing/build.mjs"
;export const tauriAdapter=e({id:"windows-tauri",label:"Windows / Tauri 2",platform:"windows",expectedPlatform:"win32",
workspace:async()=>i.mkdtemp(t.join(await i.realpath(n.tmpdir()),"runner-tauri-")),
preflight:async({root:i,config:n,signal:t,stage:e})=>(n?.windowsSigning&&e("Resolving Windows signing","Checking the selected CurrentUser certificate and signing tools; Ctrl+C cancels."),
a(i,n?.windowsSigning,t)),
packaging:async({root:n,backend:e,frontend:a,cargoOutput:d,environment:g,preflight:l,env:p,signal:u,stage:m})=>(await s(g,d,n,u),
{frontendDist:t.relative(e,a).split(t.sep).join("/"),bundle:{active:!0,targets:["nsis"],useLocalToolsDir:!0,windows:o(l)
},args:["--bundles","nsis","--ci"],waitForTree:!0,onSettlement(){
m("Waiting for native processes to exit","Packaging finished. Owned compiler or packaging processes are still running. Verification waits for the job to empty. Ctrl+C cancels.","package")
},env:l?{...p,TAURI_WINDOWS_SIGNTOOL_PATH:l.signtool}:p,async verify(n,e,s,a){
const o=t.join(n,"bundle/nsis"),d=(await i.readdir(o)).filter(i=>i.endsWith("-setup.exe"))
;if(1!==d.length)throw new Error("Expected one newly generated NSIS installer in the selected target output.")
;const g=s.binary+".exe";await i.mkdir(e),await i.copyFile(t.join(n,g),t.join(e,g),i.constants.COPYFILE_EXCL),
await i.copyFile(t.join(o,d[0]),t.join(e,d[0]),i.constants.COPYFILE_EXCL);let p={status:"unsigned",
publicCaTrust:"not-applicable"}
;return l&&(m("Signing and verifying Windows products","Verifying EXE, NSIS installer and embedded application signatures and RFC 3161 timestamps; Ctrl+C cancels.","verify"),
p=await c(e,l,g,d[0],u,a)),
m("Verifying native products","Checking product architecture, identity and integrity. Windows signing: "+p.status+". Installation and GUI execution are unverified.","verify"),
r(e,{...s,signatureStatus:p.status,signing:p})}})});
