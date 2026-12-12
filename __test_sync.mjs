// 站点严格对齐导入 端到端测试
async function test() {
  const login = await fetch('http://localhost:5000/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' })
  })
  const { token } = await login.json()
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }

  // 1) 初始站点
  const before = await fetch('http://localhost:5000/api/stations', { headers }).then(r => r.json())
  console.log('=== 初始状态 ===')
  console.log('站点数:', before.length, 'codes:', before.map(s => s.code).join(', '))

  // 2) 发 batch-sync：只保留 A 和 B，加一个新的 NEW
  const syncBody = {
    stations: [
      { name: 'A值机岛', code: 'A', type: 'checkin', description: '国内航班值机区（已更新）', positionX: 0, positionY: 0 },
      { name: 'B值机岛', code: 'B', type: 'checkin', description: '国际航班值机区', positionX: 1, positionY: 0 },
      { name: '新站点', code: 'NEW', type: 'gate', description: '新建的', positionX: 3, positionY: 2 },
    ]
  }
  console.log('\n=== POST /batch-sync ===')
  console.log('sync stations:', syncBody.stations.map(s => s.code).join(', '))
  const res = await fetch('http://localhost:5000/api/stations/batch-sync', {
    method: 'POST', headers, body: JSON.stringify(syncBody)
  })
  const result = await res.json()
  console.log('Result:', JSON.stringify(result, null, 2))

  // 3) 查验证后
  const after = await fetch('http://localhost:5000/api/stations', { headers }).then(r => r.json())
  console.log('\n=== 同步后状态 ===')
  console.log('站点数:', after.length, 'codes:', after.map(s => s.code).join(', '))
  for (const s of after) {
    console.log(`  ${s.code}: ${s.name} / ${s.type} / pos(${s.positionX},${s.positionY}) / desc="${s.description}"`)
  }

  // 4) 验证
  const hasA = after.some(s => s.code === 'A' && s.description === '国内航班值机区（已更新）')
  const hasB = after.some(s => s.code === 'B')
  const hasNew = after.some(s => s.code === 'NEW')
  const hasA指廊 = after.some(s => s.code === 'GA')
  const hasC = after.some(s => s.code === 'C')
  const correctCount = after.length === 3

  console.log('\n=== 验证 ===')
  console.log('A 更新了 description:', hasA)
  console.log('B 保留:', hasB)
  console.log('NEW 创建了:', hasNew)
  console.log('GA 被删除:', !hasA指廊)
  console.log('C 被删除:', !hasC)
  console.log('总数 = 3:', correctCount)

  const allOk = hasA && hasB && hasNew && !hasA指廊 && !hasC && correctCount && result.created === 1 && result.updated === 2 && result.deleted === 5
  console.log('\n=== ' + (allOk ? '全部通过 ✅' : '有失败 ❌') + ' ===')

  // 5) 恢复原状
  const restore = await fetch('http://localhost:5000/api/seed', { headers: { Authorization: 'Bearer ' + token } }).catch(() => null)
  console.log('\n恢复种子数据...')

  process.exit(allOk ? 0 : 1)
}

test().catch(e => console.error('FAIL:', e.message))
