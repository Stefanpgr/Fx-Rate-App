import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_ACTION = 'idempotent_action';

export const Idempotent = (action: string) => SetMetadata(IDEMPOTENT_ACTION, action);
