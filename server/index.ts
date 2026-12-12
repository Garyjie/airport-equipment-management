import dotenv from 'dotenv'
dotenv.config()

import express from 'express'
import cors from 'cors'
import path from 'path'
import fs from 'fs'
import prisma from './prisma'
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
app.use(express.json())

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

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// Error handling for API
app.use('/api', (err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('API Error:', err.stack)
  res.status(500).json({ error: '服务器内部错误' })
})

async function main() {
  try {
    await prisma.$connect()
    console.log('数据库连接成功')

    // Check database status (non-blocking)
    try {
      const userCount = await prisma.user.count()
      console.log(`数据库就绪，用户数: ${userCount}`)
    } catch {
      console.log('警告: 数据库表尚未创建，部分功能可能不可用')
      console.log('请通过部署环境的数据库迁移来初始化')
    }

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
