import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { DatabaseService } from '../database.service';
import { Prisma } from '../generated/prisma/client';
import { RegisterDto } from './register.dto';
import { lockAdmissionControl } from '../sessions/auth-admission-lock';

@Injectable()
export class RegistrationService {
  constructor(private readonly database: DatabaseService) {}

  async register(
    input: RegisterDto,
    requireCurrent?: (tx: Prisma.TransactionClient) => Promise<void>,
    onCreated?: (
      tx: Prisma.TransactionClient,
      account: { id: string },
    ) => Promise<void>,
  ) {
    const email = input.email.trim();
    const emailNormalized = email.toLowerCase();

    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });

    try {
      const create = (client: Pick<Prisma.TransactionClient, 'account'>) =>
        client.account.create({
          data: {
            email,
            emailNormalized,
            passwordHash,
          },
          select: {
            id: true,
            status: true,
          },
        });
      if (!requireCurrent) return await create(this.database.client);
      return await this.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        await requireCurrent(tx);
        const result = await create(tx);
        if (onCreated) await onCreated(tx, result);
        await requireCurrent(tx);
        return result;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'ACCOUNT_ALREADY_EXISTS',
          message: 'An account with this email already exists.',
        });
      }

      throw new ServiceUnavailableException({
        code: 'REGISTRATION_UNAVAILABLE',
        message: 'Registration is temporarily unavailable.',
      });
    }
  }
}
