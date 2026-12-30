import express from 'express'
import prisma from '../prisma'
import { authenticateToken } from '../middleware/auth'
import { cacheMiddleware } from '../cache'

const router = express.Router()

router.get('/', authenticateToken, cacheMiddleware(), async (req, res) => {
  try {
    const stations = await prisma.station.findMany({
      where: { isActive: true },
      orderBy: { positionX: 'asc' },
    })
    const result = stations.map(s => ({
      ...s,
      position: { x: s.positionX, y: s.positionY },
    }))
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: '获取站点列表失败' })
  }
})

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, code, type, description, positionX, positionY, position } = req.body

    if (!name || !code || !type) {
      return res.status(400).json({ error: '名称、代码和类型不能为空' })
    }

    const x = positionX !== undefined ? positionX : (position?.x ?? 0)
    const y = positionY !== undefined ? positionY : (position?.y ?? 0)

    const station = await prisma.station.create({
      data: {
        name,
        code,
        type,
        description,
        positionX: x,
        positionY: y,
      },
    })

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'create',
        resourceType: 'station',
        resourceId: station.id,
        details: JSON.stringify({ name, code, type }),
      },
    })

    res.status(201).json(station)
  } catch (error: any) {
    if (error.code === 'P2002' && error.meta?.target?.includes('code')) {
      return res.status(400).json({ error: '站点代码已存在' })
    }
    res.status(500).json({ error: '创建站点失败' })
  }
})

/**
 * 批量对齐导入：以 CSV 为准
 */
router.post('/batch-sync', authenticateToken, async (req, res) => {
  try {
    const { stations } = req.body as { 
      stations: Array<{ name: string; code: string; type: string; description?: string; positionX?: number; positionY?: number }> 
    }

    if (!stations || !Array.isArray(stations)) {
      return res.status(400).json({ error: 'stations 数组不能为空' })
    }

    // 校验所有站点必须有 name 和 code
    const validStations = []
    const validationErrors: string[] = []
    for (let i = 0; i < stations.length; i++) {
      const s = stations[i]
      if (!s.name?.trim() || !s.code?.trim()) {
        validationErrors.push(`第 ${i + 1} 个站点: name 和 code 不能为空`)
        continue
      }
      validStations.push(s)
    }

    // 检查 CSV 内部是否有重复 code
    const codeSet = new Set<string>()
    const duplicates: string[] = []
    for (const s of validStations) {
      if (codeSet.has(s.code)) duplicates.push(s.code)
      codeSet.add(s.code)
    }
    if (duplicates.length > 0) {
      return res.status(400).json({ 
        error: `CSV 中有重复的站点代码: ${duplicates.join(', ')}`,
        code: 'DUPLICATE_CODES'
      })
    }

    // 查所有站点（包括软删除的），code 匹配软删除的就恢复
    const allStations = await prisma.station.findMany()
    const existingByCode = new Map(allStations.map(s => [s.code, s]))
    const activeCodes = new Set(allStations.filter(s => s.isActive).map(s => s.code))

    // 分类: create(全新code) / update(匹配到code, 含软删除→恢复) / delete(活跃的但CSV没有)
    const createList = validStations.filter(s => !existingByCode.has(s.code))
    const updateList = validStations.filter(s => existingByCode.has(s.code))
    const deleteList = allStations.filter(s => s.isActive && !validStations.some(c => c.code === s.code))

    let created = 0, updated = 0, deleted = 0, unassigned = 0
    const errors: string[] = []

    // 删除前先解除设备的 stationId 和柜台的 stationId
    for (const station of deleteList) {
      // 设备：置为备机 + 清除 stationId/counterId
      const affectedDevices = await prisma.device.findMany({ 
        where: { stationId: station.id } 
      })
      for (const dev of affectedDevices) {
        await prisma.device.update({
          where: { id: dev.id },
          data: { stationId: null, counterId: null, status: 'standby' },
        })
        await prisma.deviceChangeRecord.create({
          data: {
            deviceId: dev.id,
            fromStationId: station.id,
            toStationId: null,
            fromCounterId: dev.counterId,
            toCounterId: null,
            fromStatus: dev.status,
            toStatus: 'standby',
            reason: `站点 "${station.name}" 已删除`,
            operatorId: req.user!.id,
            operatorName: req.user!.name || req.user!.username || '系统',
          },
        })
      }
      unassigned += affectedDevices.length

      // 柜台：软删除（stationId 是 required 字段不能设 null）
      await prisma.counter.updateMany({
        where: { stationId: station.id },
        data: { isActive: false },
      })

      // 站点：软删除
      await prisma.station.update({
        where: { id: station.id },
        data: { isActive: false },
      })
      deleted++
    }

    // 更新（含恢复软删除的）
    for (const s of updateList) {
      const existing = existingByCode.get(s.code)!
      try {
        await prisma.station.update({
          where: { id: existing.id },
          data: {
            name: s.name,
            code: s.code,
            type: s.type as any,
            description: s.description || '',
            positionX: s.positionX ?? existing.positionX,
            positionY: s.positionY ?? existing.positionY,
            isActive: true, // 恢复软删除的站点
          },
        })
        updated++
      } catch (err) {
        errors.push(`更新站点 ${s.code} 失败`)
      }
    }

    // 创建
    for (const s of createList) {
      try {
        await prisma.station.create({
          data: {
            name: s.name,
            code: s.code,
            type: s.type as any,
            description: s.description || '',
            positionX: s.positionX ?? 0,
            positionY: s.positionY ?? 0,
          },
        })
        created++
      } catch (err: any) {
        if (err.code === 'P2002') {
          errors.push(`站点代码 ${s.code} 已存在`)
        } else {
          errors.push(`创建站点 ${s.code} 失败`)
        }
      }
    }

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'batch-sync',
        resourceType: 'station',
        resourceId: 'batch',
        details: JSON.stringify({ created, updated, deleted, unassigned }),
      },
    })

    res.json({ created, updated, deleted, unassigned, validationErrors, errors })
  } catch (error: any) {
    console.error('批量对齐站点失败:', error)
    if (error?.code) console.error('  error code:', error.code)
    if (error?.meta) console.error('  error meta:', JSON.stringify(error.meta))
    res.status(500).json({ error: '批量对齐站点失败', detail: error?.message || String(error) })
  }
})

// ===== 以下是 /:id 动态路由，必须放在静态路径之后 =====

router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const station = await prisma.station.findUnique({
      where: { id: req.params.id },
      include: {
        counters: { orderBy: { position: 'asc' } },
      },
    })
    if (!station) {
      return res.status(404).json({ error: '站点不存在' })
    }
    const result = {
      ...station,
      position: { x: station.positionX, y: station.positionY },
    }
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: '获取站点信息失败' })
  }
})

router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const { name, code, type, description, positionX, positionY, position } = req.body

    const updateData: any = {}
    if (name) updateData.name = name
    if (code) updateData.code = code
    if (type) updateData.type = type
    if (description !== undefined) updateData.description = description
    if (positionX !== undefined) updateData.positionX = positionX
    if (positionY !== undefined) updateData.positionY = positionY
    if (position !== undefined) {
      updateData.positionX = position.x
      updateData.positionY = position.y
    }

    const station = await prisma.station.update({
      where: { id: req.params.id },
      data: updateData,
    })

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'update',
        resourceType: 'station',
        resourceId: station.id,
      },
    })

    res.json(station)
  } catch (error) {
    res.status(500).json({ error: '更新站点失败' })
  }
})

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const station = await prisma.station.findUnique({ where: { id: req.params.id } })

    if (!station) {
      return res.status(404).json({ error: '站点不存在' })
    }

    await prisma.station.update({
      where: { id: req.params.id },
      data: { isActive: false },
    })

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'delete',
        resourceType: 'station',
        resourceId: req.params.id,
      },
    })

    res.json({ message: '站点已删除' })
  } catch (error) {
    res.status(500).json({ error: '删除站点失败' })
  }
})

export default router
