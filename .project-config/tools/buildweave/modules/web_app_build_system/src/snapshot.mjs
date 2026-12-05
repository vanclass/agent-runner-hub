import{createHash as e}from"node:crypto";const t=t=>e("sha256").update(t).digest("hex")
;export function snapshotEvidence(e,n,o){const s=[e,n,o]
;if(!s.every(e=>"string"==typeof e&&/^[a-f0-9]{64}$/.test(e)))throw new Error("Incomplete source, settings or dependency evidence in the build snapshot.")
;return{schema:1,id:t(["buildweave-snapshot-v1",...s].join("\0")),sourceSha256:e,settingsSha256:n,dependenciesSha256:o}}
export async function useSnapshot(e,n,o,s){const i=t(JSON.stringify(o)),r=await e();try{s.throwIfAborted()
;const e=await n(r);await r.verify(),s.throwIfAborted()
;const o=t(JSON.stringify([r.dependencies,e.toolchain,e.nativeLock??null]));return{...e,
snapshot:snapshotEvidence(r.source,i,o)}}finally{await r.dispose()}}
