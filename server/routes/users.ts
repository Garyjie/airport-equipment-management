import express from 'express'
import bcrypt from 'bcryptjs'
import prisma from '../prisma'
import { authenticateToken, requireAdmin } from '../middleware/auth'
import { cacheMiddleware } from '../cache'

const router = express.Router()

router.get('/', authenticateToken, requireAdmin, cacheMiddleware(), async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    })
    res.json(users)
  } catch (error) {
    res.status(500).json({ error: '获取用户列表失败' })
  }
})

router.get('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    })

    if (!user) {
      return res.status(404).json({ error: '用户不存在' })
    }

    res.json(user)
  } catch (error) {
    res.status(500).json({ error: '获取用户信息失败' })
  }
})

router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { username, password, name, role } = req.body

    if (!username || !password || !name) {
      return res.status(400).json({ error: '用户名、密码和姓名不能为空' })
    }

    const existingUser = await prisma.user.findUnique({ where: { username } })
    if (existingUser) {
      return res.status(400).json({ error: '用户名已存在' })
    }

    const user = await prisma.user.create({
      data: {
        username,
        password: await bcrypt.hash(password, 10),
        name,
        role: role || 'user',
      },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    })

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'create',
        resourceType: 'user',
        resourceId: user.id,
        details: JSON.stringify({ username, name, role }),
      },
    })

    res.json(user)
  } catch (error) {
    res.status(500).json({ error: '创建用户失败' })
  }
})

/**
 * 批量严格对齐用户：以 CSV 的 username 为准
 * 规则：username 匹配 → upsert（密码为空则不改）；DB 活跃但 CSV 没有 → 软删除
 */
router.post('/batch-sync', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { users: incoming } = req.body as {
      users: Array<{ username: string; name: string; role?: string; password?: string }>
    }
    if (!incoming || !Array.isArray(incoming)) return res.status(400).json({ error: 'users 数组不能为空' })

    const seen = new Set<string>(), dupes: string[] = []
    for (const u of incoming) {
      if (!u.username?.trim() || !u.name?.trim()) {
        return res.status(400).json({ error: 'username 和 name 必填' })
      }
      if (seen.has(u.username)) dupes.push(u.username)
      seen.add(u.username)
    }
    if (dupes.length) return res.status(400).json({ error: `CSV 有重复用户名: ${dupes.join(', ')}` })

    // 禁止批量删除自己
    const incomingUsernames = new Set(incoming.map(u => u.username))
    if (!incomingUsernames.has(req.user!.username)) {
      return res.status(400).json({ error: '不能在批量对齐中删除当前登录用户' })
    }

    const allUsers = await prisma.user.findMany()
    const byUsername = new Map(allUsers.map(u => [u.username, u]))

    const createList = incoming.filter(u => !byUsername.has(u.username))
    const updateList = incoming.filter(u => byUsername.has(u.username))
    const deleteList = allUsers.filter(u => u.isActive && !incomingUsernames.has(u.username))

    let created = 0, updated = 0, deleted = 0, errors: string[] = []

    for (const u of deleteList) {
      if (u.username === req.user!.username) continue // 跳过自己
      await prisma.user.update({ where: { id: u.id }, data: { isActive: false } })
      deleted++
    }

    for (const u of incoming) {
      try {
        const role = u.role === '管理员' ? 'admin' : (u.role || 'user')
        const existing = byUsername.get(u.username)
        if (existing) {
          // 更新：name/role 必更；password 只有给了才更；恢复软删除
          const data: any = { name: u.name, role, isActive: true }
          if (u.password && u.password !== 'changeme') data.password = u.password
          await prisma.user.update({ where: { id: existing.id }, data })
          updated++
        } else {
          await prisma.user.create({
            data: {
              username: u.username,
              name: u.name,
              role,
              password: u.password || 'changeme',
            },
          })
          created++
        }
      } catch (e: any) {
        errors.push(`${u.username}: ${e.message}`)
      }
    }

    await prisma.auditLog.create({
      data: { userId: req.user!.id, action: 'batch-sync', resourceType: 'user', resourceId: 'batch',
        details: JSON.stringify({ created, updated, deleted }) },
    })
    res.json({ created, updated, deleted, errors })
  } catch (error) {
    console.error('批量对齐用户失败:', error)
    res.status(500).json({ error: '批量对齐用户失败' })
  }
})

router.put('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name, role, isActive, password } = req.body

    const data: Record<string, unknown> = {
      ...(name && { name }),
      ...(role && { role }),
      ...(isActive !== undefined && { isActive }),
      ...(password && { password: await bcrypt.hash(password, 10) }),
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data,
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        isActive: true,
      },
    })

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'update',
        resourceType: 'user',
        resourceId: user.id,
        details: JSON.stringify(data),
      },
    })

    res.json(user)
  } catch (error) {
    res.status(500).json({ error: '更新用户信息失败' })
  }
})

router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (req.user!.id === req.params.id) {
      return res.status(400).json({ error: '不能删除自己' })
    }

    const user = await prisma.user.findUnique({ where: { id: req.params.id } })

    if (!user) {
      return res.status(404).json({ error: '用户不存在' })
    }

    await prisma.user.delete({ where: { id: req.params.id } })

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'delete',
        resourceType: 'user',
        resourceId: req.params.id,
      },
    })

    res.json({ message: '用户已删除' })
  } catch (error) {
    res.status(500).json({ error: '删除用户失败' })
  }
})

export default router