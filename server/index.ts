// 必须作为第一条 import：保证 .env 在 PrismaClient 实例化前加载
import 'dotenv/config'

import express from 'express'
import cors from 'cors'
import path from 'path'
import fs from 'fs'
import jwt from 'jsonwebtoken'
import prisma from './prisma'
import { invalidateCache, registerPrewarm } from './cache'
import { createDefaultUsers, writeInitialData } from './seedData'
import authRoutes from './routes/auth'
import userRoutes from './routes/users'
import deviceTypeRoutes from './routes/deviceTypes'
import stationRoutes from './routes/stations'
import counterRoutes from './routes/counters'
import deviceRoutes from './routes/devices'
import changeRecordRoutes from './routes/changeRecords'
import paperRecordRoutes from './routes/paperRecords'
import consumableRecordRoutes from './routes/consumableRecords'
import adminRoutes from './routes/admin'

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

// API routes
app.use('/api/auth', authRoutes)
app.use('/api/users', userRoutes)
app.use('/api/device-types', deviceTypeRoutes)
app.use('/api/stations', stationRoutes)
app.use('/api/counters', counterRoutes)
app.use('/api/devices', deviceRoutes)
app.use('/api/change-records', changeRecordRoutes)
app.use('/api/paper-records', paperRecordRoutes)
app.use('/api/consumable-records', consumableRecordRoutes)
app.use('/api/admin', adminRoutes)

// 健康检查：真实访问一次数据库，可用于保活与外部监控
app.get('/api/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`
    res.json({ status: 'ok', database: 'connected', timestamp: new Date().toISOString() })
  } catch (error: any) {
    res.status(503).json({
      status: 'degraded',
      database: 'disconnected',
      message: error?.message,
      timestamp: new Date().toISOString(),
    })
  }
})

// Error handling for API
app.use('/api', (err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('API Error:', err.stack)
  res.status(500).json({ error: '服务器内部错误' })
})

async function ensureDatabase() {
  let userCount: number
  try {
    userCount = await prisma.user.count()
  } catch (error: any) {
    console.error('数据库不可用，请检查 DATABASE_URL 是否正确、构建期是否已执行 prisma db push:', error?.message)
    throw error
  }

  if (userCount > 0) {
    console.log(`数据库已初始化，用户数: ${userCount}`)
    return
  }

  console.log('数据库为空，开始写入初始数据...')
  await createDefaultUsers(prisma)
  console.log('默认账号已创建: admin/admin123, operator/operator123')

  const result = await writeInitialData(prisma)
  console.log(`初始数据写入完成: 站点 ${result.stations} 个 / 柜台 ${result.counters} 个 / 设备 ${result.devices} 台`)
}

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

// 冷启动时到海外数据库的连接偶发失败，加有限次重试，避免实例启动直接退出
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

    // 自动初始化数据库（如果表不存在）
    await ensureDatabase()

    // Try to serve Next.js static export
    const cwd = process.cwd()
    const staticDir = path.join(cwd, 'out')

    if (fs.existsSync(staticDir) && fs.existsSync(path.join(staticDir, 'index.html'))) {
      console.log('检测到 Next.js 静态导出，启用静态文件服务')
      app.use(express.static(staticDir))

      // Handle SPA routing for client-side pages (Express 5 syntax)
      app.get('/{*path}', (req, res, next) => {
        if (req.path.startsWith('/api/')) return next()

        const htmlPath = path.join(staticDir, req.path)
        const indexPath = path.join(staticDir, 'index.html')

        if (fs.existsSync(htmlPath) && fs.statSync(htmlPath).isDirectory()) {
          const dirIndex = path.join(htmlPath, 'index.html')
          if (fs.existsSync(dirIndex)) {
            return res.sendFile(dirIndex)
          }
        }

        res.sendFile(indexPath)
      })
      console.log('静态文件服务已启用')
    } else {
      console.log('未检测到静态导出，仅提供 API 服务')

      const publicDir = path.join(cwd, 'public')
      if (fs.existsSync(publicDir)) {
        app.use(express.static(publicDir))
      }
      app.get('/', (req, res) => {
        res.json({
          name: 'Airport Equipment Management API',
          status: 'running',
          endpoints: {
            auth: '/api/auth/login',
            devices: '/api/devices',
            stations: '/api/stations',
            health: '/api/health'
          }
        })
      })
    }

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`服务器运行在 http://0.0.0.0:${PORT}`)
      // 不阻塞启动，后台预热列表缓存
      void prewarmCache()
    })
  } catch (error) {
    console.error('启动失败:', error)
    process.exit(1)
  }
}

main()

process.on('SIGINT', async () => {
  await prisma.$disconnect()
  process.exit(0)
})
