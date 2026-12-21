import { Role } from '@prisma/client';

/** User gắn vào `request.user` sau khi JwtStrategy.validate() thành công. */
export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
}
