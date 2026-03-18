import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { Repository } from 'typeorm';
import {
  IdempotencyRecord,
  IdempotencyStatus,
} from './entities/idempotency-record.entity';

interface AcquireParams {
  userId: string;
  action: string;
  key: string;
  payload: Record<string, unknown>;
}

type AcquireResult =
  | { mode: 'replay'; response: unknown }
  | { mode: 'process'; recordId: string };

interface CompletedResponse {
  responsePayload: string | null;
}

@Injectable()
export class IdempotencyService {
  constructor(
    @InjectRepository(IdempotencyRecord)
    private readonly idempotencyRepository: Repository<IdempotencyRecord>,
  ) {}

  async acquire(params: AcquireParams): Promise<AcquireResult> {
    const requestHash = this.hashPayload(params.payload);

    let record = await this.idempotencyRepository.findOne({
      where: {
        userId: params.userId,
        action: params.action,
        key: params.key,
      },
    });

    if (!record) {
      record = this.idempotencyRepository.create({
        userId: params.userId,
        action: params.action,
        key: params.key,
        requestHash,
        status: IdempotencyStatus.PROCESSING,
      });

      try {
        const saved = await this.idempotencyRepository.save(record);
        return { mode: 'process', recordId: saved.id };
      } catch {
        record = await this.idempotencyRepository.findOne({
          where: {
            userId: params.userId,
            action: params.action,
            key: params.key,
          },
        });
        if (!record) {
          throw new ConflictException('Request in progress. Retry shortly');
        }
      }
    }

    if (record.requestHash !== requestHash) {
      throw new BadRequestException('Idempotency key reused with different payload');
    }

    if (record.status === IdempotencyStatus.COMPLETED) {
      return {
        mode: 'replay',
        response: this.parseResponse(record),
      };
    }

    if (record.status === IdempotencyStatus.PROCESSING) {
      throw new ConflictException('Request in progress. Retry shortly');
    }

    record.status = IdempotencyStatus.PROCESSING;
    record.lastError = null;
    record.responsePayload = null;
    const saved = await this.idempotencyRepository.save(record);
    return { mode: 'process', recordId: saved.id };
  }

  async complete(recordId: string, responseBody: unknown): Promise<void> {
    await this.idempotencyRepository.update(
      { id: recordId },
      {
        status: IdempotencyStatus.COMPLETED,
        responsePayload: JSON.stringify(responseBody),
        lastError: null,
      },
    );
  }

  async fail(recordId: string, error: unknown): Promise<void> {
    await this.idempotencyRepository.update(
      { id: recordId },
      {
        status: IdempotencyStatus.FAILED,
        lastError: error instanceof Error ? error.message : 'unknown-error',
      },
    );
  }

  private hashPayload(payload: Record<string, unknown>): string {
    const normalized = this.sortObject(payload);
    return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  }

  private sortObject(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.sortObject(item));
    }

    if (value && typeof value === 'object') {
      return Object.keys(value as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = this.sortObject((value as Record<string, unknown>)[key]);
          return acc;
        }, {});
    }

    return value;
  }

  private parseResponse(record: CompletedResponse): unknown {
    if (!record.responsePayload) {
      return { message: 'Already processed' };
    }

    try {
      return JSON.parse(record.responsePayload);
    } catch {
      return { message: 'Already processed' };
    }
  }
}
