import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient, Role } from '@prisma/client';

const prisma = new PrismaClient();

const SALT_ROUNDS = Number(process.env.BCRYPT_SALT_ROUNDS ?? 10);
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin@123456';
const MEMBER_PASSWORD = process.env.SEED_MEMBER_PASSWORD ?? 'Member@123456';

interface SeedUser {
  email: string;
  fullName: string;
  role: Role;
  password: string;
}

const seedUsers: SeedUser[] = [
  {
    email: 'admin@example.com',
    fullName: 'System Admin',
    role: Role.ADMIN,
    password: ADMIN_PASSWORD,
  },
  ...[
    { email: 'member1@example.com', fullName: 'Nguyễn Văn An' },
    { email: 'member2@example.com', fullName: 'Trần Thị Bình' },
    { email: 'member3@example.com', fullName: 'Lê Minh Cường' },
    { email: 'member4@example.com', fullName: 'Phạm Thu Dung' },
    { email: 'member5@example.com', fullName: 'Hoàng Đức Em' },
  ].map(
    (m): SeedUser => ({ ...m, role: Role.MEMBER, password: MEMBER_PASSWORD }),
  ),
];

async function main(): Promise<void> {
  for (const { password, ...data } of seedUsers) {
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    // upsert => chạy seed nhiều lần vẫn idempotent
    const user = await prisma.user.upsert({
      where: { email: data.email },
      update: { fullName: data.fullName, role: data.role, passwordHash },
      create: { ...data, passwordHash },
    });

    console.log(`✔ ${user.role.padEnd(6)} ${user.email}`);
  }

  console.log(`\nSeeded ${seedUsers.length} users (1 ADMIN, ${seedUsers.length - 1} MEMBER).`);
}

main()
  .catch((err: unknown) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
