import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AuthUser } from '../interfaces/auth-user.interface';

/**
 * Lấy user từ `request.user`.
 * - `@CurrentUser()` -> toàn bộ AuthUser
 * - `@CurrentUser('id')` -> một field
 */
export const CurrentUser = createParamDecorator(
  (field: keyof AuthUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const user = request.user;
    return field && user ? user[field] : user;
  },
);
