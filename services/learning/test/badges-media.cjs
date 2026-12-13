// Synthetic identities/quiz content; real PNG bytes; storage is an explicit test double.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { LearningCatalog } = require('../dist/catalog');
const { LearnerProgress } = require('../dist/progress');
const { LearningAssessments } = require('../dist/assessments');
const { LearningBadges, badgeStatus } = require('../dist/badges');
const { CourseThumbnails, ObjectStorage, S3ObjectStorage, safeVideoUrl, validateImage, MAX_THUMBNAIL_BYTES } = require('../dist/media');
const { LearningModule } = require('../dist/learning.module');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=','base64');

test('safe video URLs, byte limits and MIME signatures', () => {
  assert.equal(safeVideoUrl('https://example.invalid/lesson?v=1'),'https://example.invalid/lesson?v=1');
  for(const url of ['http://example.invalid','javascript:alert(1)','data:video/mp4;base64,AA','https://user:password@example.invalid/x',' https://example.invalid','https://example.invalid/with space']) assert.throws(()=>safeVideoUrl(url));
  assert.deepEqual(validateImage(png,'image/png'),png);
  for(const mime of ['image/jpeg','image/webp','image/svg+xml','toString','__proto__']) assert.throws(()=>validateImage(png,mime));
  assert.throws(()=>validateImage(Buffer.alloc(MAX_THUMBNAIL_BYTES+1),'image/png'));
  assert.throws(()=>validateImage(png.subarray(0,12),'image/png'));
  assert.throws(()=>validateImage(Buffer.from('<script>alert(1)</script>'),'image/png'));
  // Synthetic signature fixtures exercise MIME dispatch, not image decoding.
  const jpeg=Buffer.from([255,216,255,224,0,4,74,70,73,70,255,217]);
  assert.deepEqual(validateImage(jpeg,'image/jpeg'),jpeg);
  const webp=Buffer.alloc(24);webp.write('RIFF');webp.writeUInt32LE(16,4);webp.write('WEBP',8);webp.write('VP8L',12);
  assert.deepEqual(validateImage(webp,'image/webp'),webp);
  webp.writeUInt32LE(100,4);assert.throws(()=>validateImage(webp,'image/webp'));
  const now=new Date('2026-12-07T00:00:00Z');
  assert.equal(badgeStatus(now,null,now),'EXPIRED');
  assert.equal(badgeStatus(new Date(now.getTime()+1),null,now),'ACTIVE');
  assert.equal(badgeStatus(new Date(now.getTime()+1),now,now),'REVOKED');
});
test('S3-compatible immutable upload contract and unavailable default',async()=>{
  await assert.rejects(()=>new ObjectStorage().put('key',png,'image/png'),e=>e.getStatus()===503);
  const calls=[];
  const storage=new S3ObjectStorage({
    async putObject(input) {calls.push(input);return {VersionId:'synthetic-version'};},
    async getObject(input) {calls.push(input);return {Body:{async transformToByteArray(){return png;}}};},
  },'synthetic-bucket');
  assert.equal(await storage.put('key',png,'image/png'),'synthetic-version');
  assert.deepEqual(await storage.get('key','synthetic-version'),png);
  assert.equal(calls[0].IfNoneMatch,'*');
  assert.equal(calls[0].ContentType,'image/png');
  assert.equal(calls[1].VersionId,'synthetic-version');
  const retry=new S3ObjectStorage({async putObject(){throw {$metadata:{httpStatusCode:412}};},
    async getObject(){return {Body:{async transformToByteArray(){return png;}}};}},'synthetic-bucket');
  assert.equal(await retry.put('key',png,'image/png'),'immutable-key');
});

test('badge evidence and thumbnail persistence with PostgreSQL',async t=>{
  const url=new URL(process.env.LEARNING_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname));assert.equal(url.pathname,'/gigzlk_learning_test');
  const schema='learning_badges_'+randomUUID().replaceAll('-','');
  const bootstrap=new Pool({connectionString:url.toString()});
  await bootstrap.query('CREATE SCHEMA '+schema);await bootstrap.end();
  const pool=new Pool({connectionString:url.toString(),options:'-c search_path='+schema});
  try {
    for(const file of ['001_catalog.sql','002_progress.sql','003_assessments.sql','004_badges_media.sql']) await pool.query(readFileSync(join(__dirname,'../migrations',file),'utf8'));
    let denied=null,storageFails=false;
    const author={async callerScope(){return 'synthetic-author';},async require(_p,action){if(denied===action){const{ForbiddenException}=require('@nestjs/common');throw new ForbiddenException();}}};
    const learnerId=randomUUID();
    const learner={async resolve(){return {callerScope:'synthetic-learner',learnerId};},async require(_p,action){if(denied===action){const{ForbiddenException}=require('@nestjs/common');throw new ForbiddenException();}}};
    const objects=new Map();
    const storage={async put(key,bytes){if(storageFails)throw new Error('Synthetic unavailable');objects.set(key,Buffer.from(bytes));return 'synthetic-v1';},
      async get(key){return Buffer.from(objects.get(key));}};
    const catalog=new LearningCatalog(pool,author),media=new CourseThumbnails(pool,author,storage);
    const progress=new LearnerProgress(pool,learner),assessments=new LearningAssessments(pool,author,learner),badges=new LearningBadges(pool,learner,author);
    const courseId=randomUUID(),lessonId=randomUUID();
    await catalog.mutate(null,randomUUID(),{action:'CREATE',courseId,title:'Synthetic media course'});
    const lessons=[{id:lessonId,title:'Synthetic video lesson',body:'Synthetic text',videoUrl:'https://example.invalid/lesson'}];
    await catalog.mutate(null,randomUUID(),{action:'EDIT',courseId,expectedRevision:1,title:'Synthetic media course',lessons});
    let attachment;
    await t.test('file upload attaches immutable metadata and retries once without database binary',async()=>{
      const op=randomUUID();
      const result=await Promise.all([media.upload(null,op,courseId,2,'image/png',png),media.upload(null,op,courseId,2,'image/png',png)]);
      assert.deepEqual(result[0],result[1]);attachment=result[0].thumbnail;
      assert.equal(attachment.size,png.length);assert.equal(attachment.contentType,'image/png');
      assert.equal((await catalog.read(null,courseId)).revision,3);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=$1 AND data_type='bytea'",[schema])).rows[0].n,0);
      await assert.rejects(()=>media.upload(null,op,courseId,3,'image/png',png),e=>e.getStatus()===409);
    });
    await t.test('snapshot preserves video and asset; published retrieval rechecks disclosure',async()=>{
      await catalog.mutate(null,randomUUID(),{action:'PUBLISH',courseId,expectedRevision:3});
      const snapshot=(await pool.query('SELECT lessons,thumbnail FROM learning_course_version WHERE course_id=$1',[courseId])).rows[0];
      assert.deepEqual(snapshot.thumbnail,attachment);assert.equal(snapshot.lessons[0].videoUrl,lessons[0].videoUrl);
      assert.deepEqual((await media.retrieve(null,courseId)).bytes,png);
      denied='DISCLOSE';await assert.rejects(()=>media.retrieve(null,courseId),e=>e.getStatus()===403);denied=null;
      await assert.rejects(()=>media.upload(null,randomUUID(),courseId,4,'image/png',png),e=>e.getStatus()===409);
    });
    await t.test('storage failure and denied attachment preserve draft revision',async()=>{
      const draft=randomUUID();await catalog.mutate(null,randomUUID(),{action:'CREATE',courseId:draft,title:'Synthetic draft'});
      storageFails=true;await assert.rejects(()=>media.upload(null,randomUUID(),draft,1,'image/png',png));storageFails=false;
      assert.equal((await catalog.read(null,draft)).revision,1);
      denied='UPLOAD_THUMBNAIL';await assert.rejects(()=>media.upload(null,randomUUID(),draft,1,'image/png',png),e=>e.getStatus()===403);denied=null;
      assert.equal((await catalog.read(null,draft)).thumbnail,null);
      const revokedDuringUpload = new CourseThumbnails(pool,author,{...storage,async put(key,bytes,mime){
        const receipt=await storage.put(key,bytes,mime);denied='DISCLOSE';return receipt;
      }});
      await assert.rejects(()=>revokedDuringUpload.upload(null,randomUUID(),draft,1,'image/png',png),e=>e.getStatus()===403);
      denied=null;
      assert.equal((await catalog.read(null,draft)).revision,1);
      const corrupt = new CourseThumbnails(pool,author,{...storage,async get(){return Buffer.alloc(png.length);}});
      await assert.rejects(()=>corrupt.retrieve(null,courseId),e=>e.getStatus()===503);
    });
    const assessmentId=randomUUID(),question=randomUUID(),correct=randomUUID(),wrong=randomUUID();
    await progress.mutate(null,randomUUID(),{action:'ENROL',courseId,publishedRevision:4});
    await assessments.publish(null,randomUUID(),{id:assessmentId,version:1,courseId,courseRevision:4,passPercent:100,maxAttempts:2,requireCourseAcknowledgements:false,prerequisitePasses:[],
      questions:[{id:question,prompt:'Synthetic quiz',options:[{id:correct,text:'Synthetic A'},{id:wrong,text:'Synthetic B'}],correctOptionId:correct}]});
    const attempt=await assessments.start(null,randomUUID(),assessmentId,1);
    let badgeId;
    await t.test('badge requires pass and course acknowledgements; failed issuance leaves no evidence',async()=>{
      await assert.rejects(()=>badges.issue(null,randomUUID(),attempt.attemptId),e=>e.getStatus()===409);
      await assessments.submit(null,randomUUID(),attempt.attemptId,[{questionId:question,optionId:correct}]);
      await assert.rejects(()=>badges.issue(null,randomUUID(),attempt.attemptId),e=>e.getStatus()===409);
      await progress.mutate(null,randomUUID(),{action:'ACKNOWLEDGE',courseId,expectedRevision:1,lessonId});
      denied='DISCLOSE_BADGE';await assert.rejects(()=>badges.issue(null,randomUUID(),attempt.attemptId),e=>e.getStatus()===403);denied=null;
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_badge')).rows[0].n,0);
    });
    async function competingAwards(whileBlocked=()=>{}) {
      const blocker=await pool.connect(),pids=[];
      let pending;
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
          [JSON.stringify(['learning-badge-achievement',learnerId,assessmentId,1])]);
        const tracked={async connect(){const tx=await pool.connect();pids.push(tx.processID);return tx;}};
        const issuer=new LearningBadges(tracked,learner,author);
        pending=Promise.allSettled([issuer.issue(null,randomUUID(),attempt.attemptId),issuer.issue(null,randomUUID(),attempt.attemptId)]);
        const deadline=Date.now()+5000;
        for(;;){
          const waiting=await pool.query("SELECT count(*)::int n FROM pg_stat_activity WHERE pid=ANY($1::int[]) AND wait_event='advisory' AND $2=ANY(pg_blocking_pids(pid))",[pids,blocker.processID]);
          if(pids.length===2 && waiting.rows[0].n===2)break;
          assert.ok(Date.now()<deadline,'Both issuers must wait on the exact achievement lock');
          await new Promise(resolve=>setTimeout(resolve,10));
        }
        whileBlocked();await blocker.query('COMMIT');return await pending;
      } finally {
        await blocker.query('ROLLBACK').catch(()=>{});blocker.release();
        if(pending)await pending;
        denied=null;
      }
    }
    await t.test('issuance revoked during achievement lock wait rolls back both requests',async()=>{
      const outcomes=await competingAwards(()=>{denied='ISSUE_BADGE';});
      assert.ok(outcomes.every(x=>x.status==='rejected'&&x.reason.getStatus()===403));
      for(const table of ['learning_badge','learning_badge_operation','learning_badge_audit'])
        assert.equal((await pool.query('SELECT count(*)::int n FROM '+table)).rows[0].n,0);
    });
    await t.test('concurrent awards create one badge with minimal authorized summary',async()=>{
      const outcomes=await competingAwards();assert.ok(outcomes.every(x=>x.status==='fulfilled'));
      const result=outcomes.map(x=>x.value);
      assert.equal(result[0].badgeId,result[1].badgeId);badgeId=result[0].badgeId;
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_badge')).rows[0].n,1);
      const summary=await badges.verify(null,badgeId);assert.equal(summary.status,'ACTIVE');assert.ok(!JSON.stringify(summary).includes(learnerId));
      denied='VERIFY_BADGE';await assert.rejects(()=>badges.verify(null,badgeId),e=>e.getStatus()===403);denied=null;
    });
    await t.test('lost badge commit acknowledgement recovers original operation identity',async()=>{
      const uncertain={async connect(){
        const client=await pool.connect();
        return {release:()=>client.release(),async query(sql,values){
          const result=await client.query(sql,values);
          if(sql==='COMMIT')throw new Error('Synthetic lost acknowledgement');
          return result;
        }};
      }};
      const operationId=randomUUID();
      await assert.rejects(()=>new LearningBadges(uncertain,learner,author).issue(null,operationId,attempt.attemptId),e=>e.getStatus()===503);
      assert.equal((await badges.issue(null,operationId,attempt.attemptId)).badgeId,badgeId);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_badge_audit WHERE operation_id=$1',[operationId])).rows[0].n,1);
    });
    await t.test('revocation preserves evidence and never reissues the same achievement',async()=>{
      const op=randomUUID();await badges.revoke(null,op,badgeId,'ISSUED_IN_ERROR');await badges.revoke(null,op,badgeId,'ISSUED_IN_ERROR');
      assert.equal((await badges.verify(null,badgeId)).status,'REVOKED');
      assert.equal((await badges.issue(null,randomUUID(),attempt.attemptId)).badgeId,badgeId);
      await assert.rejects(()=>badges.revoke(null,op,badgeId,'CONTENT_WITHDRAWN'),e=>e.getStatus()===409);
      await assert.rejects(()=>pool.query('DELETE FROM learning_badge WHERE id=$1',[badgeId]));
      await assert.rejects(()=>pool.query('UPDATE learning_badge SET revoked_at=NULL,revocation_reason=NULL WHERE id=$1',[badgeId]));
    });
    await t.test('normal runtime denies badge and media authority',async()=>{
      const module=LearningModule.withPool(pool);
      const find=type=>module.providers.find(p=>p.provide===type).useFactory();
      await assert.rejects(()=>find(LearningBadges).issue(null,randomUUID(),attempt.attemptId),e=>e.getStatus()===503);
      await assert.rejects(()=>find(CourseThumbnails).upload(null,randomUUID(),courseId,4,'image/png',png),e=>e.getStatus()===503);
    });
  } finally {await pool.end();}
});
