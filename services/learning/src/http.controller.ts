import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { LearningCatalog } from "./catalog";
import { LearnerProgress } from "./progress";
import { LearningAssessments } from "./assessments";
import { LearningBadges } from "./badges";
import {
  DomainGuard,
  parse,
  proof,
  revision,
  text,
  uuid,
} from "./http-boundary";
const lesson = z
  .object({
    id: uuid,
    title: text(200),
    body: text(20000),
    videoUrl: z
      .string()
      .url()
      .refine((v) => {
        try {
          const u = new URL(v);
          return u.protocol === "https:" && !u.username && !u.password;
        } catch {
          return false;
        }
      })
      .optional(),
  })
  .strict();
export const catalogCommand = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("CREATE"), courseId: uuid, title: text(200) })
    .strict(),
  z
    .object({
      action: z.literal("EDIT"),
      courseId: uuid,
      expectedRevision: revision,
      title: text(200),
      lessons: z.array(lesson).max(50),
    })
    .strict(),
  z
    .object({
      action: z.literal("PUBLISH"),
      courseId: uuid,
      expectedRevision: revision,
    })
    .strict(),
  z
    .object({
      action: z.literal("ARCHIVE"),
      courseId: uuid,
      expectedRevision: revision,
    })
    .strict(),
]);
export const progressCommand = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("ENROL"),
      courseId: uuid,
      publishedRevision: revision,
    })
    .strict(),
  z
    .object({
      action: z.literal("ACKNOWLEDGE"),
      courseId: uuid,
      expectedRevision: revision,
      lessonId: uuid,
    })
    .strict(),
]);
const question = z
  .object({
    id: uuid,
    prompt: text(2000),
    options: z
      .array(z.object({ id: uuid, text: text(2000) }).strict())
      .min(2)
      .max(8),
    correctOptionId: uuid,
  })
  .strict();
export const assessmentDefinition = z
  .object({
    id: uuid,
    version: revision,
    courseId: uuid,
    courseRevision: revision,
    passPercent: z.number().int().min(1).max(100),
    maxAttempts: z.number().int().min(1).max(10),
    requireCourseAcknowledgements: z.boolean(),
    prerequisitePasses: z
      .array(z.object({ assessmentId: uuid, version: revision }).strict())
      .max(10),
    questions: z.array(question).min(1).max(50),
  })
  .strict();
export const answers = z
  .object({
    answers: z
      .array(z.object({ questionId: uuid, optionId: uuid }).strict())
      .min(1)
      .max(50),
  })
  .strict();
export const attemptStart = z
  .object({ assessmentId: uuid, version: revision })
  .strict();
export const badgeIssue = z.object({ attemptId: uuid }).strict();
export const badgeRevocation = z
  .object({ reason: z.enum(["ISSUED_IN_ERROR", "CONTENT_WITHDRAWN"]) })
  .strict();
@Controller("api/v1/learning")
@UseGuards(DomainGuard)
export class LearningController {
  constructor(
    @Inject(LearningCatalog) private readonly catalog: LearningCatalog,
    @Inject(LearnerProgress) private readonly progress: LearnerProgress,
    @Inject(LearningAssessments)
    private readonly assessments: LearningAssessments,
    @Inject(LearningBadges) private readonly badges: LearningBadges,
  ) {}
  @Post("courses/commands")
  @Header("Cache-Control", "no-store")
  course(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    return this.catalog.mutate(
      proof(req),
      parse(uuid, key),
      parse(catalogCommand, input),
    );
  }
  @Get("courses/:courseId")
  @Header("Cache-Control", "no-store")
  read(@Req() req: Record<symbol, unknown>, @Param("courseId") id: string) {
    return this.catalog.read(proof(req), parse(uuid, id));
  }
  @Post("enrolments/commands")
  @Header("Cache-Control", "no-store")
  enrol(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    return this.progress.mutate(
      proof(req),
      parse(uuid, key),
      parse(progressCommand, input),
    );
  }
  @Get("courses/:courseId/progress")
  @Header("Cache-Control", "no-store")
  readProgress(
    @Req() req: Record<symbol, unknown>,
    @Param("courseId") id: string,
  ) {
    return this.progress.read(proof(req), parse(uuid, id));
  }
  @Post("assessments")
  @Header("Cache-Control", "no-store")
  publish(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    return this.assessments.publish(
      proof(req),
      parse(uuid, key),
      parse(assessmentDefinition, input),
    );
  }
  @Post("attempts")
  @Header("Cache-Control", "no-store")
  start(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    const b = parse(attemptStart, input);
    return this.assessments.start(
      proof(req),
      parse(uuid, key),
      b.assessmentId,
      b.version,
    );
  }
  @Post("attempts/:attemptId/answers")
  @Header("Cache-Control", "no-store")
  submit(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Param("attemptId") id: string,
    @Body() input: unknown,
  ) {
    return this.assessments.submit(
      proof(req),
      parse(uuid, key),
      parse(uuid, id),
      parse(answers, input).answers,
    );
  }
  @Post("badges")
  @Header("Cache-Control", "no-store")
  issue(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    return this.badges.issue(
      proof(req),
      parse(uuid, key),
      parse(badgeIssue, input).attemptId,
    );
  }
  @Get("badges/:badgeId")
  @Header("Cache-Control", "no-store")
  verify(@Req() req: Record<symbol, unknown>, @Param("badgeId") id: string) {
    return this.badges.verify(proof(req), parse(uuid, id));
  }
  @Post("badges/:badgeId/revocation")
  @Header("Cache-Control", "no-store")
  revoke(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Param("badgeId") id: string,
    @Body() input: unknown,
  ) {
    return this.badges.revoke(
      proof(req),
      parse(uuid, key),
      parse(uuid, id),
      parse(badgeRevocation, input).reason,
    );
  }
}
