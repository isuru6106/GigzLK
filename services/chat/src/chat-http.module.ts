import {
  BadRequestException,
  Body,
  Controller,
  DynamicModule,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Module,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  HttpException,
  Injectable,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { Pool } from "pg";
import { ChatAuthority, ChatService } from "./chat";

export interface ChatRequestAuthority {
  /** Return a fresh request-local verifier bound to independently validated credentials. */
  forRequest(request: IncomingMessage): ChatAuthority;
}
const REQUEST_AUTHORITY = Symbol("ChatRequestAuthority");
const DATABASE = Symbol("ChatDatabase");
const BOUND_AUTHORITY = Symbol("RequestBoundChatAuthority");
type BoundRequest = IncomingMessage & { [BOUND_AUTHORITY]?: ChatAuthority };
@Injectable()
class ChatAdmissionGuard implements CanActivate {
  constructor(
    @Inject(REQUEST_AUTHORITY) private readonly factory: ChatRequestAuthority,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<BoundRequest>();
    try {
      const authority = this.factory.forRequest(request);
      if (!authority)
        throw new ForbiddenException("Chat authority unavailable");
      const principal = Object.freeze({ ...await authority.verify() });
      const verify = async () => {
        const now = await authority.verify();
        if (!now || now.serviceId !== principal.serviceId || now.accountId !== principal.accountId)
          throw new ForbiddenException("Chat principal changed");
        return principal;
      };
      const requireAction=authority.requireAction?.bind(authority);
      request[BOUND_AUTHORITY] = Object.freeze<ChatAuthority>({
        verify,
        ...(requireAction ? {async requireAction(supplied: import('./chat').ChatPrincipal,assignmentId:string,action:'OPEN'|'HISTORY'|'SEND'){
          await verify();
          if(supplied.accountId!==principal.accountId || supplied.serviceId!==principal.serviceId)throw new ForbiddenException('Chat principal changed');
          await requireAction!(principal,assignmentId,action);await verify();
        }} : {}),
        async requireConversation(supplied, assignmentId) {
          await verify();
          if (supplied.accountId !== principal.accountId || supplied.serviceId !== principal.serviceId)
            throw new ForbiddenException("Chat principal changed");
          const result = await authority.requireConversation(principal, assignmentId);
          await verify();
          return Object.freeze({ ...result });
        },
        async requireModeration(_supplied, conversationId, sequence) {
          await verify();
          if (!authority.requireModeration) throw new ForbiddenException("Moderation authority unavailable");
          await authority.requireModeration(principal, conversationId, sequence);
          await verify();
        },
        async requireReadReceipt(_supplied, conversationId, sequence) {
          await verify();
          if (!authority.requireReadReceipt) throw new ForbiddenException("Read receipt policy unavailable");
          await authority.requireReadReceipt(principal, conversationId, sequence);
          await verify();
        },
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Chat operation unavailable");
    }
    return true;
  }
}
function bodyFields(body: unknown, fields: string[]): Record<string, unknown> {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== fields.length ||
    !fields.every((key) => Object.hasOwn(body, key))
  ) {
    throw new BadRequestException("Invalid chat request");
  }
  return body as Record<string, unknown>;
}
function uuid(value: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
    throw new BadRequestException("Invalid UUID");
}
@Controller("internal/v1/chat/conversations")
@UseGuards(ChatAdmissionGuard)
class ChatController {
  constructor(@Inject(DATABASE) private readonly pool: Pool) {}
  private async invoke<T>(
    request: IncomingMessage,
    run: (service: ChatService) => Promise<T>,
  ): Promise<T> {
    try {
      const authority = (request as BoundRequest)[BOUND_AUTHORITY];
      if (!authority)
        throw new ForbiddenException("Chat authority unavailable");
      return await run(new ChatService(this.pool, authority));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException("Chat operation unavailable");
    }
  }
  @Post()
  @Header("Cache-Control", "no-store")
  async open(@Req() request: IncomingMessage, @Body() body: unknown) {
    const { assignmentId } = bodyFields(body, ["assignmentId"]);
    if (
      typeof assignmentId !== "string" ||
      !assignmentId.trim() ||
      assignmentId !== assignmentId.trim() ||
      assignmentId.length > 200 ||
      /[\x00-\x1f\x7f]/.test(assignmentId)
    )
      throw new BadRequestException("Invalid assignment");
    const id = await this.invoke(request, (service) =>
      service.open(assignmentId),
    );
    return { conversationId: id };
  }
  @Post(":id/messages")
  @Header("Cache-Control", "no-store")
  async send(
    @Req() request: IncomingMessage,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    uuid(id);
    const { requestId, text } = bodyFields(body, ["requestId", "text"]);
    if (
      typeof requestId !== "string" ||
      typeof text !== "string" ||
      !text.trim() ||
      [...text].length > 4000 ||
      text.includes("\u0000")
    )
      throw new BadRequestException("Invalid message");
    uuid(requestId);
    return this.invoke(request, (service) => service.send(id, requestId, text));
  }
  @Get(":id/messages")
  @Header("Cache-Control", "no-store")
  async history(
    @Req() request: IncomingMessage,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    uuid(id);
    if (Object.keys(query).some((key) => key !== "after"))
      throw new BadRequestException("Invalid query");
    const after = query.after ?? "0";
    if (
      typeof after !== "string" ||
      !/^(0|[1-9][0-9]{0,18})$/.test(after) ||
      BigInt(after) > 9223372036854775807n
    )
      throw new BadRequestException("Invalid cursor");
    return this.invoke(request, (service) => service.history(id, after));
  }
  @Post(":id/read-receipts")
  @Header("Cache-Control", "no-store")
  async read(@Req() request: IncomingMessage, @Param("id") id: string, @Body() body: unknown) {
    uuid(id);
    const { sequence } = bodyFields(body,["sequence"]);
    if (typeof sequence !== "string" || !/^[1-9][0-9]{0,18}$/.test(sequence) || BigInt(sequence)>9223372036854775807n)
      throw new BadRequestException("Invalid sequence");
    return { sequence: await this.invoke(request, service => service.markRead(id,sequence)) };
  }
  // Moderation transport is intentionally absent: cache invalidation and audience policy need review.
}
@Module({})
export class ChatHttpModule {
  static withOptions(
    pool: Pool,
    authority: ChatRequestAuthority,
  ): DynamicModule {
    if (!authority || typeof authority.forRequest !== "function")
      throw new Error("Chat request authority required");
    return {
      module: ChatHttpModule,
      controllers: [ChatController],
      providers: [
        ChatAdmissionGuard,
        { provide: DATABASE, useValue: pool },
        { provide: REQUEST_AUTHORITY, useValue: authority },
      ],
    };
  }
}
