import{settled as e}from"./command.mjs";import{createHash as t}from"node:crypto"
;const n=e=>t("sha256").update(e).digest("hex");export function snapshotEvidence(e,t,s){const i=[e,t,s]
;if(!i.every(e=>"string"==typeof e&&/^[a-f0-9]{64}$/.test(e)))throw new Error("Incomplete source, settings or dependency evidence in the build snapshot.")
;return{schema:1,id:n(["buildweave-snapshot-v1",...i].join("\0")),sourceSha256:e,settingsSha256:t,dependenciesSha256:s}}
export async function useSnapshot(t,s,i,o,r){const a=n(JSON.stringify(i)),d=await t();try{o.throwIfAborted()
;const e=await s(d)
;r("Verifying captured inputs","Checking the isolated sources and dependencies after the tools settle."),
await d.verify(),o.throwIfAborted();const t=n(JSON.stringify([d.dependencies,e.toolchain,e.nativeLock??null]));return{
...e,snapshot:snapshotEvidence(d.source,a,t)}}finally{
r("Cleaning build snapshot","Returning verified reusable dependencies and disposing of the private workspace."),
e(o)&&await d.dispose()}}
