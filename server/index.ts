import dotenv from 'dotenv'
dotenv.config()

import express from 'express'
import cors from 'cors'
import jwt from 'jsonwebtoken'
import prisma from './prisma'
import { invalidateCache, registerPrewarm } from './cache'
import authRoutes from './routes/auth'
import userRoutes from './routes/users'
import deviceTypeRoutes from './routes/deviceTypes'
import stationRoutes from './routes/stations'
import counterRoutes from './routes/counters'
import deviceRoutes from './routes/devices'
import changeRecordRoutes from './routes/changeRecords'
import paperRecordRoutes from './routes/paperRecords'
import consumableRecordRoutes from './routes/consumableRecords'

dotenv.config()

const app = express()
const PORT = process.env.PORT || 5000

app.use(cors())
app.use(express.json({ limit: '20mb' }))

// 写操作后清空列表缓存（登录/登出/健康检查不涉及业务数据，不清缓存）
app.use('/api', (req, _res, next) => {
  const isWrite = req.method !== 'GET' && req.method !== 'HEAD'
  const affectsData = !req.path.startsWith('/auth') && !req.path.startsWith('/health')
  if (isWrite && affectsData) {
    invalidateCache({ prewarm: true })
  }
  next()
})

// 列表类接口的缓存中间件在各自路由里挂载（必须在鉴权之后，避免越权读到缓存）

app.use('/api/auth', authRoutes)
app.use('/api/users', userRoutes)
app.use('/api/device-types', deviceTypeRoutes)
app.use('/api/stations', stationRoutes)
app.use('/api/counters', counterRoutes)
app.use('/api/devices', deviceRoutes)
app.use('/api/change-records', changeRecordRoutes)
app.use('/api/paper-records', paperRecordRoutes)
app.use('/api/consumable-records', consumableRecordRoutes)

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error(err.stack)
  res.status(500).json({ error: '服务器内部错误' })
})

const CACHE_PATHS = [
  '/device-types',
  '/stations',
  '/counters',
  '/devices',
  '/change-records',
  '/paper-records',
  '/consumable-records',
  '/users',
]

// 启动时与写操作后预热缓存：用内部管理员令牌请求本机接口，让列表数据提前进入内存缓存
async function prewarmCache() {
  const secret = process.env.JWT_SECRET
  if (!secret) return

  try {
    const admin = await prisma.user.findFirst({
      where: { role: 'admin', isActive: true },
      select: { id: true, username: true, role: true },
    })
    if (!admin) return

    const token = jwt.sign({ id: admin.id, username: admin.username, role: admin.role }, secret, { expiresIn: '30m' })
    const base = `http://127.0.0.1:${PORT}/api`
    const startedAt = Date.now()

    await Promise.all(
      CACHE_PATHS.map(async p => {
        try {
          await fetch(`${base}${p}`, { headers: { Authorization: `Bearer ${token}` } })
        } catch (error: any) {
          console.warn(`缓存预热失败 ${p}:`, error?.message || error)
        }
      })
    )

    console.log(`缓存预热完成，耗时 ${Date.now() - startedAt}ms`)
  } catch (error: any) {
    console.warn('缓存预热跳过:', error?.message || error)
  }
}

registerPrewarm(prewarmCache)

// 冷启动时数据库连接偶发失败，加有限次重试，避免进程启动直接退出
async function connectDatabase(attempts = 5) {
  for (let i = 1; i <= attempts; i++) {
    try {
      await prisma.$connect()
      console.log('数据库连接成功')
      return
    } catch (error: any) {
      console.warn(`数据库连接失败(${i}/${attempts}): ${error?.message || error}`)
      if (i === attempts) throw error
      await new Promise(resolve => setTimeout(resolve, 3000))
    }
  }
}

async function main() {
  try {
    await connectDatabase()

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`服务器运行在 http://localhost:${PORT}`)
      console.log(`局域网访问: http://<你的IP>:${PORT}`)
      // 不阻塞启动，后台预热列表缓存
      void prewarmCache()
    })
  } catch (error) {
    console.error('数据库连接失败:', error)
    process.exit(1)
  }
}

main()

process.on('SIGINT', async () => {
  await prisma.$disconnect()
  process.exit(0)
})
