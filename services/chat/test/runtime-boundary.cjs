const {test}=require('node:test');const assert=require('node:assert/strict');
const {runtimeBoundary}=require('../dist/runtime-boundary');
const {UnavailableChatAuthority}=require('../dist/chat');
const {DeniedSocketAuthority}=require('../dist/socket-gateway');
test('Chat defaults and reviewed profile retain independent membership/admission denial',async()=>{
 assert.equal(runtimeBoundary({}).profile,'DISABLED');
 const selected=runtimeBoundary({CHAT_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',NODE_ENV:'test'});
 assert.equal(selected.acceptingAuthorityInstalled,false);assert.ok(selected.unresolvedContracts.includes('CONVERSATION_MEMBERSHIP_LOOKUP'));
 await assert.rejects(new UnavailableChatAuthority().verify());await assert.rejects(new DeniedSocketAuthority().admit({}));
});
for(const mode of ['production','staging',''])test('Chat rejects profile activation in '+mode,()=>{
 assert.throws(()=>runtimeBoundary({CHAT_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',NODE_ENV:mode}));
});
test('Chat rejects malformed profile',()=>assert.throws(()=>runtimeBoundary({CHAT_RUNTIME_PROFILE:'true',NODE_ENV:'test'})));
