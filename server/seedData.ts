import { randomUUID } from 'crypto'
import bcrypt from 'bcryptjs'
import type { PrismaClient } from '@prisma/client'
import rawData from './data/initial-data.json'

// 初始数据来源：应急备份管理员统计表.xls（主机 PC 的 SN 清单）
// 结构：航站楼 -> 区域（站点）-> 柜台 -> 设备
interface InitialDeviceType {
  name: string
  category: string
  description: string
  icon: string
  attributes: string
}

interface InitialStation {
  key: string
  name: string
  code: string
  type: string
  description: string
  positionX: number
  positionY: number
}

interface InitialCounter {
  key: string
  stationKey: string
  name: string
  position: number
}

interface InitialDevice {
  name: string
  serialNumber: string
  typeName: string
  status: string
  stationKey: string
  counterKey: string | null
  position: number
}

export interface InitialData {
  meta: {
    source: string
    generatedAt: string
    sourceRows: number
    devices: number
    stations: number
    counters: number
    duplicatesRemoved: Array<{ sn: string; term: string; area: string; loc: string }>
  }
  deviceTypes: InitialDeviceType[]
  stations: InitialStation[]
  counters: InitialCounter[]
  devices: InitialDevice[]
}

export const initialData = rawData as InitialData

export interface SeedResult {
  deviceTypes: number
  stations: number
  counters: number
  devices: number
}

const CHUNK = 200

function chunk<T>(list: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < list.length; i += size) result.push(list.slice(i, i + size))
  return result
}

/**
 * 写入真实初始数据（站点 / 柜台 / 设备 / 设备类型）。
 * 调用前请确保相关表为空，seed 脚本会先清空所有表。
 */
export async function writeInitialData(client: PrismaClient): Promise<SeedResult> {
  // 1. 设备类型
  await client.deviceType.createMany({
    data: initialData.deviceTypes.map(t => ({
      id: randomUUID(),
      name: t.name,
      category: t.category,
      description: t.description,
      icon: t.icon,
      attributes: t.attributes,
    })),
  })
  const typeRows = await client.deviceType.findMany({ select: { id: true, name: true } })
  const typeIdByName = new Map(typeRows.map(t => [t.name, t.id]))
  const defaultTypeId = typeIdByName.get('主机PC') || typeRows[0]?.id
  if (!defaultTypeId) throw new Error('设备类型初始化失败')

  // 2. 站点
  const stationIdByKey = new Map<string, string>()
  await client.station.createMany({
    data: initialData.stations.map(s => {
      const id = randomUUID()
      stationIdByKey.set(s.key, id)
      return {
        id,
        name: s.name,
        code: s.code,
        type: s.type,
        description: s.description,
        positionX: s.positionX,
        positionY: s.positionY,
      }
    }),
  })

  // 3. 柜台
  const counterIdByKey = new Map<string, string>()
  const counterRows = initialData.counters.map(c => {
    const stationId = stationIdByKey.get(c.stationKey)
    if (!stationId) throw new Error(`柜台 ${c.key} 找不到所属站点 ${c.stationKey}`)
    const id = randomUUID()
    counterIdByKey.set(c.key, id)
    return { id, stationId, name: c.name, position: c.position }
  })
  for (const part of chunk(counterRows, CHUNK)) {
    await client.counter.createMany({ data: part })
  }

  // 4. 设备
  const deviceRows = initialData.devices.map(d => {
    const stationId = stationIdByKey.get(d.stationKey)
    if (!stationId) throw new Error(`设备 ${d.serialNumber} 找不到所属站点 ${d.stationKey}`)
    const counterId = d.counterKey ? counterIdByKey.get(d.counterKey) ?? null : null
    return {
      id: randomUUID(),
      name: d.name,
      typeId: typeIdByName.get(d.typeName) || defaultTypeId,
      serialNumber: d.serialNumber,
      status: d.status,
      stationId,
      counterId,
      position: d.position,
      customData: '{}',
    }
  })
  for (const part of chunk(deviceRows, CHUNK)) {
    await client.device.createMany({ data: part })
  }

  return {
    deviceTypes: initialData.deviceTypes.length,
    stations: initialData.stations.length,
    counters: initialData.counters.length,
    devices: initialData.devices.length,
  }
}

/**
 * 创建默认账号（仅在数据库为空时使用）
 */
export async function createDefaultUsers(client: PrismaClient) {
  const hashedAdminPassword = await bcrypt.hash('admin123', 10)
  const hashedOperatorPassword = await bcrypt.hash('operator123', 10)

  const admin = await client.user.create({
    data: { username: 'admin', password: hashedAdminPassword, name: '系统管理员', role: 'admin', isActive: true },
  })
  const operator = await client.user.create({
    data: { username: 'operator', password: hashedOperatorPassword, name: '设备操作员', role: 'user', isActive: true },
  })

  return { admin, operator }
}
