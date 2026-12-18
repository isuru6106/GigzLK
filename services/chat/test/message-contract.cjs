const test=require('node:test');
const assert=require('node:assert/strict');
const {parseNativeChatMessage}=require('../dist/message-contract');
const {MessageSchema,SendSchema}=require('../dist/transport-schemas');
const native={sequence:'1',sender_id:'worker',body:'Hello',created_at:'2026-12-18T00:00:00.000Z'};
test('native Zod and canonical message parser agree on text and tombstones',()=>{
  for(const value of [native,{...native,body:null},{...native,body:null,deleted:true}]){
    assert.equal(MessageSchema.safeParse(value).success,true);
    const result=parseNativeChatMessage(value);
    assert.deepEqual(MessageSchema.parse(value),result);
    assert.equal(result.body,value.body);
    assert.equal(result.deleted,value.body===null?true:undefined);
  }
  for(const value of [{...native,body:'',deleted:true},{...native,deleted:true},{...native,body:null,deleted:false},
      {...native,sequence:'0'},{...native,body:'\ud800'},{...native,body:0},
      {...native,created_at:'2026-02-30T00:00:00.000Z'},{...native,extra:'private'}]){
    assert.throws(()=>parseNativeChatMessage(value));
    assert.equal(MessageSchema.safeParse(value).success,false);
  }
  assert.equal(SendSchema.safeParse({conversationId:'00000000-0000-4000-8000-000000000001',requestId:'00000000-0000-4000-8000-000000000002',text:null}).success,false);
});
