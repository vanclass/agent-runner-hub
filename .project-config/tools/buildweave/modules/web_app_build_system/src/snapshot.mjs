import{createHash as e}from"node:crypto";const t=t=>e("sha256").update(t).digest("hex")
;export function snapshotEvidence(e,n,s){const i=[e,n,s]
;if(!i.every(e=>"string"==typeof e&&/^[a-f0-9]{64}$/.test(e)))throw new Error("Incomplete source, settings or dependency evidence in the build snapshot.")
;return{schema:1,id:t(["buildweave-snapshot-v1",...i].join("\0")),sourceSha256:e,settingsSha256:n,dependenciesSha256:s}}
export async function useSnapshot(e,n,s,i,o){const a=t(JSON.stringify(s)),r=await e();try{i.throwIfAborted()
;const e=await n(r)
;o("Verifying captured inputs","Checking the isolated sources and dependencies after the tools settle."),
await r.verify(),i.throwIfAborted();const s=t(JSON.stringify([r.dependencies,e.toolchain,e.nativeLock??null]));return{
...e,snapshot:snapshotEvidence(r.source,a,s)}}finally{
o("Cleaning build snapshot","Returning verified reusable dependencies and disposing of the private workspace."),
await r.dispose()}}
