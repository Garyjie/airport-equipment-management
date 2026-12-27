import { PrismaClient } from '@prisma/client'

// 云端使用 Supabase PostgreSQL，连接串由 DATABASE_URL 环境变量提供
const prisma = new PrismaClient()

export default prisma
