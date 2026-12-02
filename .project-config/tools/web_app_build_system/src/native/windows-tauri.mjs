import i from"node:fs/promises";import n from"node:os";import t from"node:path"
;import{desktopAdapter as e}from"../tauri.mjs";import{copyNsis as s}from"./nsis.mjs"
;import{verifyProducts as a}from"./products.mjs"
;import{resolveSigning as r,signingOverride as o,signProducts as d}from"../signing/build.mjs"
;export const tauriAdapter=e({id:"windows-tauri",label:"Windows / Tauri 2",platform:"windows",expectedPlatform:"win32",
workspace:async()=>i.mkdtemp(t.join(await i.realpath(n.tmpdir()),"runner-tauri-")),
preflight:async({root:i,config:n,signal:t,stage:e})=>(n?.windowsSigning&&e("Resolving Windows signing","Checking the selected CurrentUser certificate and signing tools; Ctrl+C cancels."),
r(i,n?.windowsSigning,t)),
packaging:async({root:n,backend:e,frontend:r,cargoOutput:l,environment:g,preflight:c,env:p,signal:u,stage:m})=>(await s(g,l,n,u),
{frontendDist:t.relative(e,r).split(t.sep).join("/"),bundle:{active:!0,targets:["nsis"],useLocalToolsDir:!0,windows:o(c)
},args:["--bundles","nsis","--ci"],env:c?{...p,TAURI_WINDOWS_SIGNTOOL_PATH:c.signtool}:p,async verify(n,e,s,r){
const o=t.join(n,"bundle/nsis"),l=(await i.readdir(o)).filter(i=>i.endsWith("-setup.exe"))
;if(1!==l.length)throw new Error("Expected one newly generated NSIS installer in the selected target output.")
;const g=s.binary+".exe";await i.mkdir(e),await i.copyFile(t.join(n,g),t.join(e,g),i.constants.COPYFILE_EXCL),
await i.copyFile(t.join(o,l[0]),t.join(e,l[0]),i.constants.COPYFILE_EXCL);let p={status:"unsigned",
publicCaTrust:"not-applicable"}
;return c&&(m("Signing and verifying Windows products","Verifying EXE, NSIS installer and embedded application signatures and RFC 3161 timestamps; Ctrl+C cancels.","verify"),
p=await d(e,c,g,l[0],u,r)),
m("Verifying native products","Checking architecture, identity, integrity and stable inputs. Windows signing: "+p.status+". Installation and GUI execution are unverified.","verify"),
a(e,{...s,signatureStatus:p.status,signing:p})}})});
