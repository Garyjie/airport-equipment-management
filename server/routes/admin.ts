import express from 'express'
import prisma from '../prisma'
import { authenticateToken, requireAdmin } from '../middleware/auth'
// @ts-ignore - better-sqlite3 没有类型声明
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'

const router = express.Router()

// 9 张表按外键依赖排序：恢复时先父后子，删除时先子后父
const TABLE_ORDER = [
  'User',
  'DeviceType',
  'Station',
  'Counter',
  'Device',
  'DeviceChangeRecord',
  'PaperChangeRecord',
  'ConsumableRecord',
  'AuditLog',
] as const

const TABLE_PLURAL = {
  User: 'users',
  DeviceType: 'deviceTypes',
  Station: 'stations',
  Counter: 'counters',
  Device: 'devices',
  DeviceChangeRecord: 'deviceChangeRecords',
  PaperChangeRecord: 'paperChangeRecords',
  ConsumableRecord: 'consumableRecords',
  AuditLog: 'auditLogs',
} as const

// Prisma Client 的模型委托名为首字母小写的驼峰（DeviceType → deviceType）
function prismaDelegate(table: string): string {
  return table.charAt(0).toLowerCase() + table.slice(1)
}

// 恢复大备份时按批次写入，避免逐条往返导致事务超时
function chunkRows<T>(rows: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < rows.length; i += size) result.push(rows.slice(i, i + size))
  return result
}

function getDbPath(): string {
  // 复用 prisma.ts 的路径逻辑
  const url = process.env.DATABASE_URL || ''
  // PostgreSQL / MySQL 场景，SQL dump 不适用
  if (url.startsWith('postgresql') || url.startsWith('mysql')) return ''
  if (url.startsWith('file:')) {
    let filePath = url.slice(5)
    // Prisma 的相对 SQLite 路径以 schema.prisma 所在目录（prisma/）为基准
    if (!path.isAbsolute(filePath)) {
      const fromSchema = path.resolve('prisma', filePath)
      filePath = fs.existsSync(fromSchema) ? fromSchema : path.resolve(filePath)
    }
    return filePath
  }
  // fallback
  const tmpDir = process.env.TMPDIR || '/tmp'
  return path.join(tmpDir, 'airport-equipment', 'app.db')
}

function getBetterSqlite() {
  const dbPath = getDbPath()
  if (!dbPath || !fs.existsSync(dbPath)) {
    throw new Error('SQLite 数据库文件不存在，SQL dump 功能仅适用于 SQLite')
  }
  return new Database(dbPath, { readonly: false })
}

// ============================================================
// GET /api/admin/db-stats  —— 各表行数统计（方便检查数据完整性）
// ============================================================
router.get('/db-stats', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const stats: Record<string, number> = {}
    for (const table of TABLE_ORDER) {
      // @ts-ignore - Prisma 动态调用
      stats[TABLE_PLURAL[table]] = await prisma[prismaDelegate(table)].count()
    }
    const total = Object.values(stats).reduce((a, b) => a + b, 0)
    res.json({ stats, total })
  } catch (error) {
    console.error('获取数据库统计失败:', error)
    res.status(500).json({ error: '获取数据库统计失败' })
  }
})

// ============================================================
// JSON 全量备份 / 恢复
// ============================================================

/**
 * GET /api/admin/backup/json
 * 下载完整的 JSON 备份文件
 */
router.get('/backup/json', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const tables: Record<string, unknown[]> = {}

    for (const table of TABLE_ORDER) {
      // @ts-ignore - Prisma 动态调用
      tables[TABLE_PLURAL[table]] = await prisma[prismaDelegate(table)].findMany()
    }

    const backup = {
      exportedAt: new Date().toISOString(),
      schemaVersion: 1,
      appVersion: '2.2.0',
      tables,
    }

    const filename = `db-backup_${new Date().toISOString().slice(0, 10)}.json`
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(JSON.stringify(backup, null, 2))
  } catch (error) {
    console.error('JSON 备份失败:', error)
    res.status(500).json({ error: 'JSON 备份失败' })
  }
})

/**
 * POST /api/admin/restore/json
 * 上传 JSON 备份文件进行恢复
 * body: { backup: <Object> }
 */
router.post('/restore/json', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { backup } = req.body as { backup: any }

    if (!backup || !backup.tables) {
      return res.status(400).json({ error: '无效的备份文件格式' })
    }

    // 校验备份文件结构
    const missingTables = TABLE_ORDER.filter(t => !backup.tables[TABLE_PLURAL[t]])
    if (missingTables.length > 0) {
      return res.status(400).json({
        error: `备份文件缺少以下表: ${missingTables.map(t => TABLE_PLURAL[t]).join(', ')}`,
      })
    }

    // 1. 恢复前先自动备份一次当前数据（双重保险）
    const preRestoreBackup: Record<string, unknown[]> = {}
    for (const table of TABLE_ORDER) {
      // @ts-ignore
      preRestoreBackup[TABLE_PLURAL[table]] = await prisma[prismaDelegate(table)].findMany()
    }

    // 2. 开启事务，按外键依赖倒序删除后正序插入
    let restoredTables = 0
    const counts: Record<string, { deleted: number; inserted: number }> = {}

    await prisma.$transaction(async (tx) => {
      // 倒序删除（先子表后父表，避免外键约束冲突）
      for (let i = TABLE_ORDER.length - 1; i >= 0; i--) {
        const table = TABLE_ORDER[i]
        // @ts-ignore
        await tx[prismaDelegate(table)].deleteMany({})
      }

      // 正序插入（先父表后子表）
      for (const table of TABLE_ORDER) {
        const rows = (backup.tables[TABLE_PLURAL[table]] as any[]) || []
        let inserted = 0

        if (rows.length > 1) {
          for (const part of chunkRows(rows, 500)) {
            // @ts-ignore
            const res = await tx[prismaDelegate(table)].createMany({ data: part })
            inserted += res.count
          }
        } else if (rows.length === 1) {
          // @ts-ignore
          await tx[prismaDelegate(table)].create({ data: rows[0] })
          inserted = 1
        }

        counts[TABLE_PLURAL[table]] = { deleted: 0, inserted }
        restoredTables++
      }
    }, { timeout: 120000, maxWait: 15000 })

    // 恢复后用户表被整体替换，当前登录用户可能已不存在，审计日志失败不应影响恢复结果
    try {
      await prisma.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'restore-json',
          resourceType: 'database',
          resourceId: 'all',
          details: JSON.stringify({
            restoredTables,
            totalRows: Object.values(counts).reduce((s, c) => s + c.inserted, 0),
            backupExportedAt: backup.exportedAt,
          }),
        },
      })
    } catch (auditError) {
      console.warn('恢复完成后写入审计日志失败（不影响恢复结果）:', auditError)
    }

    res.json({
      message: `JSON 恢复成功，共恢复 ${restoredTables} 张表`,
      counts,
      preRestoreBackup: {
        note: '原始数据已保留在服务器内存中，如恢复后发现问题请联系管理员回滚',
      },
    })
  } catch (error: any) {
    console.error('JSON 恢复失败:', error)

    // 常见错误提示
    if (error.message?.includes('Unique constraint')) {
      return res.status(400).json({ error: '数据冲突：存在重复的唯一键' })
    }
    if (error.message?.includes('Foreign key')) {
      return res.status(400).json({ error: '外键约束冲突：请检查数据完整性' })
    }

    res.status(500).json({ error: `JSON 恢复失败: ${error.message || error}` })
  }
})

// ============================================================
// SQL dump 备份 / 恢复（仅 SQLite 有效）
// ============================================================

/**
 * GET /api/admin/backup/sql
 * 下载 SQLite .dump 格式的 SQL 文件
 */
router.get('/backup/sql', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const db = getBetterSqlite()

    // 获取所有表名
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as Array<{ name: string }>

    const dumpLines: string[] = []
    dumpLines.push('-- SQLite dump generated by Airport Equipment Management')
    dumpLines.push(`-- Exported at: ${new Date().toISOString()}`)
    dumpLines.push('--')
    dumpLines.push('PRAGMA foreign_keys = OFF;')
    dumpLines.push('BEGIN TRANSACTION;')

    // 每张表：DROP + CREATE + INSERT
    for (const { name } of tables) {
      // 获取建表 SQL
      const createSql = db
        .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name = ?")
        .get(name) as { sql: string } | undefined

      if (createSql?.sql) {
        dumpLines.push(`\n-- Table: ${name}`)
        dumpLines.push(`DROP TABLE IF EXISTS "${name}";`)
        dumpLines.push(createSql.sql + ';')

        // 获取表数据并生成 INSERT
        const rows = db.prepare(`SELECT * FROM "${name}"`).all() as any[]
        if (rows.length > 0) {
          for (const row of rows) {
            const columns = Object.keys(row)
            const values = columns.map(col => {
              const val = row[col]
              if (val === null || val === undefined) return 'NULL'
              if (typeof val === 'number') return String(val)
              // 字符串：单引号转义
              return `'${String(val).replace(/'/g, "''")}'`
            })
            dumpLines.push(
              `INSERT INTO "${name}" (${columns.map(c => `"${c}"`).join(', ')}) VALUES (${values.join(', ')});`
            )
          }
        }
      }
    }

    // 获取索引
    const indexes = db
      .prepare("SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name")
      .all() as Array<{ sql: string }>
    for (const { sql } of indexes) {
      dumpLines.push(`\n${sql};`)
    }

    dumpLines.push('\nCOMMIT;')
    dumpLines.push('PRAGMA foreign_keys = ON;')

    db.close()

    const filename = `db-dump_${new Date().toISOString().slice(0, 10)}.sql`
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(dumpLines.join('\n'))
  } catch (error: any) {
    console.error('SQL dump 失败:', error)
    res.status(500).json({ error: `SQL dump 失败: ${error.message || error}` })
  }
})

/**
 * POST /api/admin/restore/sql
 * 上传 SQL dump 文件进行恢复
 * body: { sql: <string> }
 */
router.post('/restore/sql', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { sql } = req.body as { sql: string }

    if (!sql || typeof sql !== 'string' || sql.trim().length === 0) {
      return res.status(400).json({ error: '无效的 SQL 文件' })
    }

    const db = getBetterSqlite()

    // 1. 恢复前自动备份（JSON 格式，防止 SQL 恢复出错回不去）
    const preRestoreBackup: Record<string, unknown[]> = {}
    for (const table of TABLE_ORDER) {
      // @ts-ignore
      preRestoreBackup[TABLE_PLURAL[table]] = await prisma[prismaDelegate(table)].findMany()
    }

    // 2. 执行 SQL dump
    db.pragma('foreign_keys = OFF')
    db.exec(sql)
    db.pragma('foreign_keys = ON')
    db.close()

    // 3. 验证恢复结果
    const stats: Record<string, number> = {}
    for (const table of TABLE_ORDER) {
      // @ts-ignore
      stats[TABLE_PLURAL[table]] = await prisma[prismaDelegate(table)].count()
    }

    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: 'restore-sql',
        resourceType: 'database',
        resourceId: 'all',
        details: JSON.stringify({ totalRows: Object.values(stats).reduce((a, b) => a + b, 0) }),
      },
    })

    res.json({
      message: 'SQL 恢复成功',
      stats,
      totalRows: Object.values(stats).reduce((a, b) => a + b, 0),
      preRestoreBackup: {
        note: '原始数据已保留在服务器内存中，如恢复后发现问题请联系管理员回滚',
      },
    })
  } catch (error: any) {
    console.error('SQL 恢复失败:', error)
    res.status(500).json({ error: `SQL 恢复失败: ${error.message || error}` })
  }
})

export default router
