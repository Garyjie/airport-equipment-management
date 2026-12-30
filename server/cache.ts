import { RequestHandler } from 'express'

// 列表类接口的内存缓存：数据库在海外，单次查询开销大，命中缓存可显著加快页面加载
const DEFAULT_TTL_MS = 5 * 60 * 1000
const PREWARM_DELAY_MS = 1500

interface CacheEntry {
  body: string
  expiresAt: number
}

const cache = new Map<string, CacheEntry>()

let prewarmTask: (() => Promise<void>) | null = null
let prewarmTimer: NodeJS.Timeout | null = null

/** 注册缓存预热函数，写操作后与启动时都会调用 */
export function registerPrewarm(task: () => Promise<void>) {
  prewarmTask = task
}

export function cacheMiddleware(ttlMs: number = DEFAULT_TTL_MS): RequestHandler {
  return (req, res, next) => {
    if (req.method !== 'GET') {
      next()
      return
    }

    const key = req.originalUrl
    const hit = cache.get(key)
    if (hit && hit.expiresAt > Date.now()) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('X-Data-Cache', 'HIT')
      res.send(hit.body)
      return
    }

    const originalJson = res.json.bind(res)
    res.json = (body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        cache.set(key, { body: JSON.stringify(body), expiresAt: Date.now() + ttlMs })
        res.setHeader('X-Data-Cache', 'MISS')
      }
      return originalJson(body)
    }

    next()
  }
}

/** 清空缓存；prewarm 为 true 时在写操作后延时重新预热，避免下一次读取变慢 */
export function invalidateCache(options: { prewarm?: boolean } = {}) {
  cache.clear()

  if (!options.prewarm || !prewarmTask) return

  if (prewarmTimer) clearTimeout(prewarmTimer)
  prewarmTimer = setTimeout(() => {
    prewarmTimer = null
    prewarmTask?.().catch(error => {
      console.warn('缓存重新预热失败:', error?.message || error)
    })
  }, PREWARM_DELAY_MS)
}
