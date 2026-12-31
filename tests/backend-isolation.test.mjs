import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {pixupConfigurationStatus} from '../server/pixup-credentials.mjs'

const approved='abcdefghijklmnopqrst'
const original='humusyinebbvevrzafxm'
const key='a'.repeat(64)
const endpoint=(ref,name)=>'https://'+ref+'.supabase.co/functions/v1/'+name
function isolate(env,fetch){
 const c=vm.createContext({env,Request,Response,URL,Date,Map,Set,Promise,Uint8Array,TextEncoder,crypto,btoa,AbortSignal,console,fetch})
 vm.runInContext(readFileSync('server/supabase-migration.mjs','utf8')+'\n'+readFileSync('server/supabase-sync.mjs','utf8'),c)
 return c
}
test('Fuego requires the exact independent Supabase project and endpoint',()=>{
 const env={FUEGO_SUPABASE_PROJECT_REF:approved,FUEGO_MIGRATION_KEY:key,FUEGO_MIGRATION_URL:endpoint(approved,'fuego-stage'),FUEGO_SUPABASE_SYNC_KEY:key,FUEGO_SUPABASE_SYNC_URL:endpoint(approved,'fuego-sync-v2')}
 const c=isolate(env,()=>assert.fail('Unexpected network request'))
 const migration=()=>vm.runInContext('fuegoMigrationTarget(env)',c)
 assert.equal(migration(),env.FUEGO_MIGRATION_URL)
 for(const wrong of [endpoint(original,'fuego-stage'),endpoint(approved,'safirion-stage'),endpoint(approved,'fuego-stage')+'?x=1',endpoint(approved,'fuego-stage')+'/extra','https://'+approved+'.supabase.co.evil.test/functions/v1/fuego-stage','https://user@'+approved+'.supabase.co/functions/v1/fuego-stage']){
  env.FUEGO_MIGRATION_URL=wrong
  assert.equal(migration(),null)
 }
 env.FUEGO_MIGRATION_URL=endpoint(original,'fuego-stage');env.FUEGO_SUPABASE_PROJECT_REF=original
 assert.equal(migration(),null)
 env.FUEGO_MIGRATION_URL=endpoint(approved,'fuego-stage');delete env.FUEGO_SUPABASE_PROJECT_REF
 assert.equal(migration(),null)
})
test('Wrong project blocks stage before listing R2 or making any remote call',async()=>{
 const env={FUEGO_SUPABASE_PROJECT_REF:approved,FUEGO_MIGRATION_KEY:key,FUEGO_MIGRATION_URL:endpoint(original,'fuego-stage'),FUEGO_SUPABASE_SYNC_URL:endpoint(original,'fuego-sync-v2'),FUEGO_SUPABASE_SYNC_KEY:key,KYC_BUCKET:{list(){assert.fail('R2 listing must not start')}}}
 const c=isolate(env,()=>assert.fail('No cross-project call permitted'))
 const result=await vm.runInContext('stageGatewayPage(new Request("https://fuego.test/api/internal/supabase-migration",{method:"POST",headers:{"X-Fuego-Migration":env.FUEGO_MIGRATION_KEY}}),env)',c)
 assert.equal(result.status,503)
 assert.equal((await result.json()).error,'MIGRATION_NOT_CONFIGURED')
 assert.equal((await vm.runInContext('fuegoDatabaseHealth(env)',c)).status,'not_configured')
})
test('Mirror health only calls the approved origin and rejects redirects',async()=>{
 const env={FUEGO_SUPABASE_PROJECT_REF:approved,FUEGO_SUPABASE_SYNC_KEY:key,FUEGO_SUPABASE_SYNC_URL:endpoint(approved,'fuego-sync-v2')}
 let calls=0
 const c=isolate(env,(target,options)=>{
   calls++
   assert.equal(target,env.FUEGO_SUPABASE_SYNC_URL)
   assert.equal(options.redirect,'error')
   return Promise.resolve(Response.json({database:'online',count:0}))
 })
 assert.equal((await vm.runInContext('fuegoDatabaseHealth(env)',c)).status,'online')
 assert.equal(calls,1)
})
test('Provider credentials from generic legacy Pixup environment are never accepted',async()=>{
 const old={PIXUP_CLIENT_ID:'legacy-test-id',PIXUP_CLIENT_SECRET:'legacy-test-secret',KYC_BUCKET:{get:async()=>null}}
 assert.equal((await pixupConfigurationStatus(old)).configured,false)
 const own={FUEGO_PIXUP_CLIENT_ID:'fuego-test-id',FUEGO_PIXUP_CLIENT_SECRET:'fuego-test-secret',KYC_BUCKET:{get:async()=>null}}
 assert.equal((await pixupConfigurationStatus(own)).configured,true)
})
