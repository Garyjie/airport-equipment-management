import { PrismaClient } from '@prisma/client'
import path from 'path'
import fs from 'fs'

// 仅在没有显式设置 DATABASE_URL 或指向默认占位时，才使用可写临时目录（Trae 平台）
if (!process.env.DATABASE_URL || process.env.DATABASE_URL.includes('app.db')) {
  const tmpDir = process.env.TMPDIR || '/tmp'
  const dbDir = path.join(tmpDir, 'airport-equipment')
  try {
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true })
    }
    process.env.DATABASE_URL = `file:${path.join(dbDir, 'app.db')}`
  } catch {
    // 沙箱或权限受限环境，尝试使用默认的 prisma/dev.db
    process.env.DATABASE_URL = 'file:./prisma/dev.db'
  }
}

const prisma = new PrismaClient()

export default prisma
