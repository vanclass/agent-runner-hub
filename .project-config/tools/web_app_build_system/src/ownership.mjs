import t from"node:fs/promises";import r from"node:path"
;import{acquireLease as e,releaseLease as i,childWriter as o}from"./lease.mjs";const n=new Map
;export function buildEnvironment(t){const r=n.get(t)?.owner.token;return r?{...process.env,RUNNER_WEB_APP_BUILD_LEASE:r
}:process.env}export function buildWriter(t){return o(n.get(t))}
export async function withBuildOwnership(o,a,c,s,u,l=!1){
if(r.resolve(a)!==r.join(o,".project-config/managed/web-app-launch/cache"))throw new Error("Build coordination must stay in this checkout.")
;if(await t.mkdir(a,{recursive:!0
}),await t.realpath(a)!==r.resolve(a))throw new Error("Build cache must be a plain checkout directory.")
;s("Waiting for this checkout's build","Let the current build/preparation finish, or cancel with Ctrl+C.")
;const p=await e(o,a,c,s);try{n.set(o,p),c.throwIfAborted();const t=l?buildWriter(o):()=>{};try{return await u()
}finally{t()}}finally{n.delete(o),await i(p)}}
