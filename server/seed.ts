import dotenv from 'dotenv'
dotenv.config()

import prisma from './prisma'
import { createDefaultUsers, writeInitialData } from './seedData'

/**
 * 初始化数据库：清空所有业务数据后，写入真实初始数据
 * 数据来源：server/data/initial-data.json（应急备份管理员统计表.xls）
 */
async function main() {
  console.log('开始初始化数据库...')

  await prisma.paperChangeRecord.deleteMany({})
  await prisma.consumableRecord.deleteMany({})
  await prisma.deviceChangeRecord.deleteMany({})
  await prisma.device.deleteMany({})
  await prisma.counter.deleteMany({})
  await prisma.station.deleteMany({})
  await prisma.deviceType.deleteMany({})
  await prisma.auditLog.deleteMany({})
  await prisma.user.deleteMany({})

  console.log('已清空现有数据')

  await createDefaultUsers(prisma)
  console.log('创建默认账号: admin / admin123, operator / operator123')

  const result = await writeInitialData(prisma)

  console.log('')
  console.log('========================================')
  console.log('  数据库初始化完成！')
  console.log('========================================')
  console.log(`  设备类型: ${result.deviceTypes} 种`)
  console.log(`  站点（区域）: ${result.stations} 个`)
  console.log(`  柜台 / 登机口: ${result.counters} 个`)
  console.log(`  设备: ${result.devices} 台`)
  console.log('')
  console.log('  默认登录账号:')
  console.log('    admin / admin123  (管理员)')
  console.log('    operator / operator123  (普通用户)')
  console.log('========================================')
}

main()
  .catch(e => {
    console.error('数据库初始化失败:', e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
