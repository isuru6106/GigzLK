import { BadRequestException, ConflictException, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { CatalogAuthority } from './catalog';
import { LearnerAuthority } from './progress';

export type Question = { id: string; prompt: string; options: { id: string; text: string }[]; correctOptionId: string };
export type AssessmentDefinition = {
  id: string; version: number; courseId: string; courseRevision: number;
  passPercent: number; maxAttempts: number; requireCourseAcknowledgements: boolean;
  prerequisitePasses: { assessmentId: string; version: number }[]; questions: Question[];
};
type Answer = { questionId: string; optionId: string };
function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw new BadRequestException('Invalid identifier');
  return value;
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new BadRequestException('Invalid assessment number');
  return value;
}
function keys(value: object, expected: string[]) {
  if (!value || Object.keys(value).sort().join(',') !== expected.sort().join(',')) throw new BadRequestException('Invalid assessment fields');
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000 || value.includes('\0')) throw new BadRequestException('Invalid assessment text');
  return value.trim();
}
export function validateDefinition(input: AssessmentDefinition): AssessmentDefinition {
  keys(input, ['id','version','courseId','courseRevision','passPercent','maxAttempts','requireCourseAcknowledgements','prerequisitePasses','questions']);
  if (typeof input.requireCourseAcknowledgements !== 'boolean' || !Array.isArray(input.questions) ||
      input.questions.length < 1 || input.questions.length > 50 || !Array.isArray(input.prerequisitePasses) ||
      input.prerequisitePasses.length > 10) throw new BadRequestException('Invalid assessment bounds');
  const questions = input.questions.map(question => {
    keys(question, ['id','prompt','options','correctOptionId']);
    if (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 8) throw new BadRequestException('Invalid options');
    const options = question.options.map(option => { keys(option, ['id','text']); return { id: id(option.id), text: text(option.text) }; });
    if (new Set(options.map(option => option.id)).size !== options.length || !options.some(option => option.id === question.correctOptionId)) throw new BadRequestException('Invalid answer key');
    return { id: id(question.id), prompt: text(question.prompt), options, correctOptionId: id(question.correctOptionId) };
  });
  const prerequisitePasses = input.prerequisitePasses.map(prerequisite => {
    keys(prerequisite, ['assessmentId','version']);
    return { assessmentId: id(prerequisite.assessmentId), version: integer(prerequisite.version, 1, 2147483646) };
  });
  if (new Set(questions.map(question => question.id)).size !== questions.length ||
      new Set(prerequisitePasses.map(p => JSON.stringify(p))).size !== prerequisitePasses.length ||
      prerequisitePasses.some(p => p.assessmentId === input.id && p.version >= input.version)) throw new BadRequestException('Invalid assessment references');
  return {
    id: id(input.id), version: integer(input.version, 1, 2147483646),
    courseId: id(input.courseId), courseRevision: integer(input.courseRevision, 1, 2147483646),
    passPercent: integer(input.passPercent, 1, 100), maxAttempts: integer(input.maxAttempts, 1, 10),
    requireCourseAcknowledgements: input.requireCourseAcknowledgements, prerequisitePasses, questions,
  };
}
export function grade(definition: AssessmentDefinition, input: Answer[]) {
  if (!Array.isArray(input) || input.length !== definition.questions.length) throw new BadRequestException('Every question requires one answer');
  const answers = input.map(answer => { keys(answer, ['questionId','optionId']); return { questionId: id(answer.questionId), optionId: id(answer.optionId) }; });
  if (new Set(answers.map(answer => answer.questionId)).size !== answers.length) throw new BadRequestException('Duplicate answer');
  let correct = 0;
  for (const question of definition.questions) {
    const answer = answers.find(answer => answer.questionId === question.id);
    if (!answer || !question.options.some(option => option.id === answer.optionId)) throw new BadRequestException('Answer ownership mismatch');
    correct += Number(answer.optionId === question.correctOptionId);
  }
  return { correct, total: definition.questions.length, passed: correct * 100 >= definition.passPercent * definition.questions.length };
}
export class LearningAssessments {
  constructor(private readonly pool: Pool, private readonly author: CatalogAuthority = new CatalogAuthority(),
    private readonly learner: LearnerAuthority = new LearnerAuthority()) {}

  private async transaction<T>(run: (tx: PoolClient) => Promise<T>): Promise<T> {
    const tx = await this.pool.connect().catch(() => { throw new ServiceUnavailableException('Learning storage unavailable'); });
    try { await tx.query('BEGIN'); const result = await run(tx); await tx.query('COMMIT'); return result; }
    catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Assessment outcome unavailable');
    } finally { tx.release(); }
  }
  private async operation(tx: PoolClient, scope: string, operationId: string, binding: string) {
    if (typeof scope !== 'string' || !scope.trim() || scope !== scope.trim() || scope.length > 255) throw new ServiceUnavailableException('Learning authority unavailable');
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([scope, operationId])]);
    const previous = await tx.query('SELECT binding,result FROM learning_assessment_operation WHERE caller_scope=$1 AND operation_id=$2', [scope, operationId]);
    if (previous.rows[0] && previous.rows[0].binding !== binding) throw new ConflictException('Operation binding conflict');
    return previous.rows[0];
  }
  private async save(tx: PoolClient, scope: string, operationId: string, binding: string, result: unknown,
    action: string, assessmentId: string, version: number, learnerId: string | null) {
    await tx.query('INSERT INTO learning_assessment_operation VALUES($1,$2,$3,$4)', [scope, operationId, binding, JSON.stringify(result)]);
    await tx.query('INSERT INTO learning_assessment_audit(caller_scope,operation_id,action,assessment_id,assessment_version,learner_id) VALUES($1,$2,$3,$4,$5,$6)',
      [scope, operationId, action, assessmentId, version, learnerId]);
  }
  async publish(proof: unknown, operationId: string, input: AssessmentDefinition) {
    id(operationId);
    const definition = validateDefinition(input);
    const scope = await this.author.callerScope(proof);
    const binding = JSON.stringify({ action: 'PUBLISH_ASSESSMENT', definition });
    return this.transaction(async tx => {
      await this.author.require(proof, 'ATTEMPT', definition.courseId, tx);
      const previous = await this.operation(tx, scope, operationId, binding);
      if (previous) { await this.author.require(proof, 'DISCLOSE', definition.courseId, tx); return previous.result; }
      const course = await tx.query('SELECT state,published_revision FROM learning_course WHERE id=$1 FOR SHARE', [definition.courseId]);
      await this.author.require(proof, 'PUBLISH_ASSESSMENT', definition.courseId, tx);
      if (course.rows[0]?.state !== 'PUBLISHED' || course.rows[0].published_revision !== definition.courseRevision) throw new ConflictException('Published course required');
      for (const prerequisite of definition.prerequisitePasses) {
        const found = await tx.query('SELECT 1 FROM learning_assessment_version WHERE id=$1 AND version=$2', [prerequisite.assessmentId, prerequisite.version]);
        if (!found.rows.length) throw new ConflictException('Prerequisite version unavailable');
      }
      const inserted = await tx.query('INSERT INTO learning_assessment_version VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',
        [definition.id, definition.version, definition.courseId, definition.courseRevision, JSON.stringify(definition)]);
      if (!inserted.rows.length) throw new ConflictException('Assessment version exists');
      const result = { assessmentId: definition.id, version: definition.version, courseId: definition.courseId, courseRevision: definition.courseRevision };
      await this.author.require(proof, 'DISCLOSE', definition.courseId, tx);
      await this.save(tx, scope, operationId, binding, result, 'PUBLISH', definition.id, definition.version, null);
      return result;
    });
  }
  async start(proof: unknown, operationId: string, assessmentId: string, version: number) {
    id(operationId); id(assessmentId); integer(version, 1, 2147483646);
    const identity = await this.learner.resolve(proof);
    const learnerId = id(identity.learnerId);
    const binding = JSON.stringify({ action: 'START', learnerId, assessmentId, version });
    return this.transaction(async tx => {
      const found = await tx.query('SELECT definition FROM learning_assessment_version WHERE id=$1 AND version=$2', [assessmentId, version]);
      const definition: AssessmentDefinition = found.rows[0]?.definition;
      if (!definition) throw new ConflictException('Assessment unavailable');
      await this.learner.require(proof, 'ATTEMPT', definition.courseId, learnerId, tx);
      const previous = await this.operation(tx, identity.callerScope, operationId, binding);
      if (previous) { await this.learner.require(proof, 'DISCLOSE', definition.courseId, learnerId, tx); return previous.result; }
      const course = await tx.query('SELECT state FROM learning_course WHERE id=$1 FOR SHARE', [definition.courseId]);
      await this.learner.require(proof, 'START_ASSESSMENT', definition.courseId, learnerId, tx);
      if (course.rows[0]?.state !== 'PUBLISHED') throw new ConflictException('Course unavailable');
      const enrolled = await tx.query('SELECT published_revision,acknowledged_lessons FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE', [definition.courseId, learnerId]);
      // Recheck the exact mutation permission after any enrolment-row lock wait.
      // DISCLOSE alone cannot authorize allocating an assessment attempt.
      await this.learner.require(proof, 'START_ASSESSMENT', definition.courseId, learnerId, tx);
      if (enrolled.rows[0]?.published_revision !== definition.courseRevision) throw new ConflictException('Exact-version enrolment required');
      if (definition.requireCourseAcknowledgements) {
        const lessons = await tx.query('SELECT lessons FROM learning_course_version WHERE course_id=$1 AND revision=$2', [definition.courseId, definition.courseRevision]);
        if (!lessons.rows[0].lessons.every((lesson: { id: string }) => enrolled.rows[0].acknowledged_lessons.includes(lesson.id))) throw new ConflictException('Course acknowledgements required');
      }
      for (const prerequisite of definition.prerequisitePasses) {
        const passed = await tx.query("SELECT 1 FROM learning_assessment_attempt WHERE assessment_id=$1 AND assessment_version=$2 AND learner_id=$3 AND state='SUBMITTED' AND result->>'passed'='true'",
          [prerequisite.assessmentId, prerequisite.version, learnerId]);
        if (!passed.rows.length) throw new ConflictException('Prerequisite pass required');
      }
      const count = await tx.query('SELECT count(*)::int AS n FROM learning_assessment_attempt WHERE assessment_id=$1 AND assessment_version=$2 AND learner_id=$3', [assessmentId, version, learnerId]);
      if (count.rows[0].n >= definition.maxAttempts) throw new ConflictException('Attempt limit reached');
      const attemptId = randomUUID();
      await tx.query("INSERT INTO learning_assessment_attempt(id,assessment_id,assessment_version,learner_id,state) VALUES($1,$2,$3,$4,'STARTED')", [attemptId, assessmentId, version, learnerId]);
      const result = { attemptId, assessmentId, version, questions: definition.questions.map(({ correctOptionId, ...question }) => question) };
      await this.learner.require(proof, 'DISCLOSE', definition.courseId, learnerId, tx);
      await this.save(tx, identity.callerScope, operationId, binding, result, 'START', assessmentId, version, learnerId);
      return result;
    });
  }
  async submit(proof: unknown, operationId: string, attemptId: string, input: Answer[]) {
    id(operationId); id(attemptId);
    if (!Array.isArray(input) || input.length > 50) throw new BadRequestException('Invalid answers');
    const answers = input.map(answer => { keys(answer, ['questionId','optionId']); return { questionId: id(answer.questionId), optionId: id(answer.optionId) }; }).sort((a,b) => a.questionId.localeCompare(b.questionId));
    const identity = await this.learner.resolve(proof);
    const learnerId = id(identity.learnerId);
    const binding = JSON.stringify({ action: 'SUBMIT', learnerId, attemptId, answers });
    return this.transaction(async tx => {
      const discovery = await tx.query('SELECT a.assessment_id,a.assessment_version,v.definition FROM learning_assessment_attempt a JOIN learning_assessment_version v ON v.id=a.assessment_id AND v.version=a.assessment_version WHERE a.id=$1 AND a.learner_id=$2', [attemptId, learnerId]);
      const row = discovery.rows[0];
      if (!row) throw new ConflictException('Attempt unavailable');
      const definition: AssessmentDefinition = row.definition;
      await this.learner.require(proof, 'ATTEMPT', definition.courseId, learnerId, tx);
      const previous = await this.operation(tx, identity.callerScope, operationId, binding);
      if (previous) { await this.learner.require(proof, 'DISCLOSE', definition.courseId, learnerId, tx); return previous.result; }
      await tx.query('SELECT id FROM learning_assessment_attempt WHERE id=$1 FOR UPDATE', [attemptId]);
      await this.learner.require(proof, 'SUBMIT_ASSESSMENT', definition.courseId, learnerId, tx);
      const result = { attemptId, assessmentId: row.assessment_id, version: row.assessment_version, ...grade(definition, answers) };
      const updated = await tx.query("UPDATE learning_assessment_attempt SET state='SUBMITTED',result=$2 WHERE id=$1 AND state='STARTED' RETURNING id", [attemptId, JSON.stringify(result)]);
      if (!updated.rows.length) throw new ConflictException('Attempt already submitted');
      await this.learner.require(proof, 'DISCLOSE', definition.courseId, learnerId, tx);
      await this.save(tx, identity.callerScope, operationId, binding, result, 'SUBMIT', row.assessment_id, row.assessment_version, learnerId);
      return result;
    });
  }
}
