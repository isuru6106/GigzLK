// S3 protocol test double: no external resource or real user image is used.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createReviewedThumbnailStorage } = require('../dist/scoped-storage');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=','base64');
const key = 'learning/thumbnails/' + createHash('sha256').update(png).digest('hex');
const env = {NODE_ENV:'test', LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
function fixture() {
  let allowed=true; const calls=[];
  const options={bucket:'synthetic-private-thumbnails', assertCurrent(){},
    authorize(){if(!allowed)throw Error('Synthetic ownership withdrawn');},
    client:{async putObject(input){calls.push(input);return {VersionId:'v1'};},
      async getObject(input){calls.push(input);return {Body:{async transformToByteArray(){return png;}}};}}};
  return {options,calls,revoke(){allowed=false;}};
}
test('private bucket, fixed namespace, exact content hash and immutable version are enforced',async()=>{
  const f=fixture(),s=createReviewedThumbnailStorage(env,f.options);
  assert.equal(await s.put(key,png,'image/png'),'v1');
  assert.deepEqual(await s.get(key,'v1'),png);
  assert.equal(f.calls[0].Bucket,'synthetic-private-thumbnails');assert.equal(f.calls[0].IfNoneMatch,'*');
  assert.equal(f.calls[1].VersionId,'v1');assert.equal(f.calls[0].ACL,undefined);
  for(const bad of ['other/'+key,key+'/../x','learning/thumbnails/'+'0'.repeat(64)])
    await assert.rejects(()=>s.put(bad,png,'image/png'));
  await assert.rejects(()=>s.get(key,''));
  f.revoke();await assert.rejects(()=>s.get(key,'v1'));assert.equal(f.calls.length,2);
});
test('missing config, production, MIME mismatch and asynchronous local policy deny',async()=>{
  assert.throws(()=>createReviewedThumbnailStorage({},fixture().options));
  assert.throws(()=>createReviewedThumbnailStorage({...env,NODE_ENV:'production'},fixture().options));
  assert.throws(()=>createReviewedThumbnailStorage(env,{...fixture().options,bucket:''}));
  const f=fixture(),s=createReviewedThumbnailStorage(env,f.options);
  await assert.rejects(()=>s.put(key,png,'image/jpeg'));assert.equal(f.calls.length,0);
  f.options.authorize=async()=>{};
  await assert.rejects(()=>createReviewedThumbnailStorage(env,f.options).get(key,'v1'));
});
test('ownership withdrawal during storage wait prevents disclosure',async()=>{
  const f=fixture();f.options.client.getObject=async()=>{f.revoke();return {Body:{async transformToByteArray(){return png;}}};};
  await assert.rejects(()=>createReviewedThumbnailStorage(env,f.options).get(key,'v1'));
});
