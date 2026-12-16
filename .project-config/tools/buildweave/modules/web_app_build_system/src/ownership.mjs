import e from"node:fs/promises";import t from"node:path";import{acquireLease as r,releaseLease as o}from"./lease.mjs"
;import{activityStep as i,underLease as n}from"./command.mjs";const a=new Map;export function buildEnvironment(e){
const t=a.get(e)?.owner.token;return t?{...process.env,RUNNER_WEB_APP_BUILD_LEASE:t}:process.env}
export async function withBuildOwnership(c,s,h,l,p){
if(t.resolve(s)!==t.join(c,".project-config/managed/web-app-launch/cache"))throw new Error("Build coordination must stay in this checkout.")
;if(await e.mkdir(s,{recursive:!0
}),await e.realpath(s)!==t.resolve(s))throw new Error("Build cache must be a plain checkout directory.")
;l("Waiting for this checkout's build","Let the current build or preparation finish, or cancel this request."),i("lock")
;const u=await r(c,s,h,l);let m;i("native");try{return a.set(c,u),await n(u,h,p)}catch(e){throw m=e,e}finally{
a.delete(c),i("cleanup");try{await o(u)}catch(e){if(!m)throw e;m.releaseError=e}i("native")}}
