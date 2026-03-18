import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from, of, throwError } from 'rxjs';
import { catchError, mergeMap, switchMap } from 'rxjs/operators';
import { IDEMPOTENT_ACTION } from './idempotent.decorator';
import { IdempotencyService } from './idempotency.service';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const action = this.reflector.getAllAndOverride<string>(IDEMPOTENT_ACTION, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!action) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<{
      user?: { sub?: string };
      headers: Record<string, string | string[] | undefined>;
      body?: Record<string, unknown>;
      params?: Record<string, unknown>;
      query?: Record<string, unknown>;
    }>();

    const userId = request.user?.sub;
    if (!userId) {
      return next.handle();
    }

    const keyFromHeader = request.headers['idempotency-key'];
    const key = Array.isArray(keyFromHeader) ? keyFromHeader[0] : keyFromHeader;

    if (!key) {
      return next.handle();
    }

    const payload = {
      body: request.body ?? {},
      params: request.params ?? {},
      query: request.query ?? {},
    };

    return from(this.idempotencyService.acquire({ userId, action, key, payload })).pipe(
      switchMap((decision) => {
        if (decision.mode === 'replay') {
          return of(decision.response);
        }

        return next.handle().pipe(
          mergeMap((responseBody) =>
            from(this.idempotencyService.complete(decision.recordId, responseBody)).pipe(
              switchMap(() => of(responseBody)),
            ),
          ),
          catchError((error: unknown) =>
            from(this.idempotencyService.fail(decision.recordId, error)).pipe(
              switchMap(() => throwError(() => error)),
            ),
          ),
        );
      }),
    );
  }
}
