import type { Device, DeviceType, Station, Counter, DeviceChangeRecord, PaperChangeRecord, User, UserRole, StationType, DeviceStatus } from './types'
import { statusColors, stationTypeLabels } from './types'

function escapeCSV(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return ''
  const str = String(value)
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function downloadFile(content: string, filename: string, type: string): boolean {
  try {
    const BOM = '\uFEFF'
    const blob = new Blob([BOM + content], { type: `${type};charset=utf-8` })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    return true
  } catch (err) {
    console.error('文件下载失败:', err)
    return false
  }
}

export function exportDevicesCSV(
  devices: Device[],
  deviceTypes: DeviceType[],
  stations: Station[],
  counters: Counter[]
): boolean {
  try {
  // headers 与导入模板保持一致，确保导出文件可直接再导入
  const headers = ['设备名称', '设备类型', '序列号', '状态', '所属站点', '所属柜台']
  
  // 先按站点排序，然后同一站点内按柜台排序，备机放在最后
  const sortedDevices = [...devices].sort((a, b) => {
    // 首先区分有站点和无站点（备机区）
    const aHasStation = !!a.stationId && a.status !== 'standby'
    const bHasStation = !!b.stationId && b.status !== 'standby'
    
    // 有站点的在前，无站点（备机）的在后
    if (aHasStation && !bHasStation) return -1
    if (!aHasStation && bHasStation) return 1
    
    // 如果都是有站点的，按站点名称排序
    if (aHasStation && bHasStation) {
      const aStation = stations.find(s => s.id === a.stationId)
      const bStation = stations.find(s => s.id === b.stationId)
      const stationCompare = (aStation?.name || '').localeCompare(bStation?.name || '', 'zh-CN')
      if (stationCompare !== 0) return stationCompare
      
      // 同一站点内按柜台名称排序
      const aCounter = counters.find(c => c.id === a.counterId)
      const bCounter = counters.find(c => c.id === b.counterId)
      return (aCounter?.name || '').localeCompare(bCounter?.name || '', 'zh-CN')
    }
    
    // 如果都是备机，按设备名称排序
    return a.name.localeCompare(b.name, 'zh-CN')
  })
  
  const rows = sortedDevices.map(device => {
    const type = deviceTypes.find(t => t.id === device.typeId)
    const station = stations.find(s => s.id === device.stationId)
    const counter = counters.find(c => c.id === device.counterId)
    
    return [
      escapeCSV(device.name),
      escapeCSV(type?.name),
      escapeCSV(device.serialNumber),
      escapeCSV(statusColors[device.status]?.label),
      escapeCSV(device.status === 'standby' ? '库房（备机区）' : (station?.name || '')),
      escapeCSV(counter?.name),
    ].join(',')
  })

  const csv = [headers.join(','), ...rows].join('\n')
  return downloadFile(csv, `设备列表_${new Date().toLocaleDateString('zh-CN')}.csv`, 'text/csv')
  } catch (err) {
    console.error('导出设备列表失败:', err)
    return false
  }
}

export function exportStationsCSV(stations: Station[], counters: Counter[], devices: Device[]): boolean {
  try {
  // headers 与导入模板保持一致，增加 position 列确保导出可再导入
  const headers = ['站点名称', '站点代码', '站点类型', '描述', '位置X', '位置Y']
  
  const rows = stations.map(station => {
    return [
      escapeCSV(station.name),
      escapeCSV(station.code),
      escapeCSV(stationTypeLabels[station.type] || ''),
      escapeCSV(station.description),
      escapeCSV(station.position?.x ?? 0),
      escapeCSV(station.position?.y ?? 0),
    ].join(',')
  })

  const csv = [headers.join(','), ...rows].join('\n')
  return downloadFile(csv, `站点列表_${new Date().toLocaleDateString('zh-CN')}.csv`, 'text/csv')
  } catch (err) {
    console.error('导出站点列表失败:', err)
    return false
  }
}

export function exportChangeRecordsCSV(
  records: DeviceChangeRecord[],
  devices: Device[],
  stations: Station[],
  counters: Counter[]
): boolean {
  try {
  const headers = ['设备名称', '序列号', '原站点', '新站点', '原柜台', '新柜台', '原状态', '新状态', '变更原因', '操作员', '操作时间']
  
  const rows = records.map(record => {
    const device = devices.find(d => d.id === record.deviceId)
    const fromStation = stations.find(s => s.id === record.fromStationId)
    const toStation = stations.find(s => s.id === record.toStationId)
    const fromCounter = counters.find(c => c.id === record.fromCounterId)
    const toCounter = counters.find(c => c.id === record.toCounterId)
    
    return [
      escapeCSV(device?.name),
      escapeCSV(device?.serialNumber),
      escapeCSV(fromStation?.name),
      escapeCSV(toStation?.name),
      escapeCSV(fromCounter?.name),
      escapeCSV(toCounter?.name),
      escapeCSV(statusColors[record.fromStatus]?.label),
      escapeCSV(statusColors[record.toStatus]?.label),
      escapeCSV(record.reason),
      escapeCSV(record.operatorName),
      escapeCSV(new Date(record.createdAt).toLocaleString('zh-CN')),
    ].join(',')
  })

  const csv = [headers.join(','), ...rows].join('\n')
  return downloadFile(csv, `更换记录_${new Date().toLocaleDateString('zh-CN')}.csv`, 'text/csv')
  } catch (err) {
    console.error('导出更换记录失败:', err)
    return false
  }
}

export function exportPaperRecordsCSV(records: PaperChangeRecord[], devices: Device[]): boolean {
  try {
  const headers = ['设备名称', '纸张类型', '数量', '操作员', '备注', '操作时间']
  
  const rows = records.map(record => {
    const device = devices.find(d => d.id === record.deviceId)
    
    return [
      escapeCSV(device?.name),
      escapeCSV(record.paperType),
      escapeCSV(record.quantity),
      escapeCSV(record.operatorName),
      escapeCSV(record.notes),
      escapeCSV(new Date(record.createdAt).toLocaleString('zh-CN')),
    ].join(',')
  })

  const csv = [headers.join(','), ...rows].join('\n')
  return downloadFile(csv, `换纸记录_${new Date().toLocaleDateString('zh-CN')}.csv`, 'text/csv')
  } catch (err) {
    console.error('导出换纸记录失败:', err)
    return false
  }
}

// ==================== 导入功能 ====================

function parseCSV(content: string): string[][] {
  // 去掉 UTF-8 BOM 和首尾空白
  let cleanContent = content
  if (cleanContent.charCodeAt(0) === 0xFEFF) {
    cleanContent = cleanContent.slice(1)
  }
  // 统一换行符：\r\n 和 \r 都转成 \n
  cleanContent = cleanContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  
  const lines = cleanContent.split('\n').filter(line => line.trim())
  return lines.map(line => {
    const values: string[] = []
    let current = ''
    let inQuotes = false
    
    for (let i = 0; i < line.length; i++) {
      const char = line[i]
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"'
          i++
        } else {
          inQuotes = !inQuotes
        }
      } else if (char === ',' && !inQuotes) {
        values.push(current.trim())
        current = ''
      } else {
        current += char
      }
    }
    values.push(current.trim())
    return values
  })
}

// 导入设备模板
export function downloadDeviceTemplate(): boolean {
  try {
  const headers = ['设备名称', '设备类型', '序列号', '状态', '所属站点', '所属柜台']
  const example = ['CUSS-B01', 'CUSS 自助值机机', 'CUSS2024010', '备机', 'A值机岛', '']
  const csv = [headers.join(','), example.join(',')].join('\n')
  return downloadFile(csv, `设备导入模板.csv`, 'text/csv')
  } catch (err) {
    console.error('下载设备模板失败:', err)
    return false
  }
}

export function parseDevicesCSV(
  content: string,
  deviceTypes: DeviceType[],
  stations: Station[],
  counters: Counter[]
): { devices: Omit<Device, 'id' | 'createdAt' | 'updatedAt'>[]; errors: string[] } {
  const rows = parseCSV(content)
  console.log('parseDevicesCSV - 总行数:', rows.length)
  console.log('parseDevicesCSV - 设备类型列表:', deviceTypes.map(t => t.name))
  console.log('parseDevicesCSV - 站点列表:', stations.map(s => s.name))
  
  if (rows.length < 2) {
    return { devices: [], errors: ['文件为空或格式不正确'] }
  }

  const statusMap: Record<string, DeviceStatus> = {
    '使用中': 'active',
    '备机': 'standby',
    '损坏': 'damaged',
    '送修': 'repair',
  }

  const devices: Omit<Device, 'id' | 'createdAt' | 'updatedAt'>[] = []
  const errors: string[] = []

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]
    console.log(`parseDevicesCSV - 第 ${i + 1} 行:`, row)
    
    if (row.length < 4) {
      errors.push(`第 ${i + 1} 行: 数据列数不足，期望至少4列`)
      continue
    }

    const [name, typeName, serialNumber, statusStr, stationName, counterName] = row
    
    console.log(`parseDevicesCSV - 第 ${i + 1} 行解析结果:`)
    console.log(`  name: "${name}"`)
    console.log(`  typeName: "${typeName}"`)
    console.log(`  serialNumber: "${serialNumber}"`)
    console.log(`  statusStr: "${statusStr}"`)
    console.log(`  stationName: "${stationName}"`)
    
    if (!name || !typeName || !serialNumber) {
      errors.push(`第 ${i + 1} 行: 设备名称、类型和序列号不能为空`)
      continue
    }

    let type = deviceTypes.find(t => t.name === typeName)
    if (!type) {
      if (!deviceTypes[0]) {
        errors.push(`第 ${i + 1} 行: 系统中没有任何设备类型，无法导入`)
        continue
      }
      type = deviceTypes[0]
      errors.push(`第 ${i + 1} 行: 未找到设备类型 "${typeName}"，已使用默认类型 "${type.name}"。当前系统设备类型: ${deviceTypes.map(t => t.name).join(', ')}`)
    }

    const status = statusMap[statusStr] || 'standby'
    
    let stationId: string | undefined
    if (stationName) {
      const station = stations.find(s => s.name === stationName)
      if (station) {
        stationId = station.id
      } else {
        errors.push(`第 ${i + 1} 行: 未找到站点 "${stationName}"，该设备将作为备机不分配站点。当前系统站点: ${stations.map(s => s.name).join(', ')}`)
      }
    }

    let counterId: string | undefined
    if (counterName && status === 'active') {
      const counter = counters.find(c => c.name === counterName && c.stationId === stationId)
      if (counter) {
        counterId = counter.id
      }
    }

    devices.push({
      name,
      typeId: type.id,
      serialNumber,
      status,
      stationId,
      counterId,
      position: devices.length + 1,
      customData: {},
    })
  }

  return { devices, errors }
}

// 导入站点模板
export function downloadStationTemplate(): boolean {
  try {
  const headers = ['站点名称', '站点代码', '站点类型', '描述', '位置X', '位置Y']
  const example = ['D值机岛', 'D', '值机岛', '国际航班值机区', '3', '0']
  const csv = [headers.join(','), example.join(',')].join('\n')
  return downloadFile(csv, `站点导入模板.csv`, 'text/csv')
  } catch (err) {
    console.error('下载站点模板失败:', err)
    return false
  }
}

export function parseStationsCSV(content: string): { 
  stations: Omit<Station, 'id' | 'createdAt'>[]; 
  errors: string[] 
} {
  const rows = parseCSV(content)
  console.log('parseStationsCSV - 总行数:', rows.length)
  
  if (rows.length < 2) {
    return { stations: [], errors: ['文件为空或格式不正确'] }
  }

  const typeMap: Record<string, StationType> = {
    '值机岛': 'checkin',
    '登机口': 'gate',
    '自助服务区': 'selfservice'
  }

  const stations: Omit<Station, 'id' | 'createdAt'>[] = []
  const errors: string[] = []

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]
    console.log(`parseStationsCSV - 第 ${i + 1} 行:`, row)
    
    if (row.length < 3) {
      errors.push(`第 ${i + 1} 行: 数据列数不足`)
      continue
    }

    const [name, code, typeStr, description, posX, posY] = row
    
    console.log(`parseStationsCSV - 第 ${i + 1} 行解析结果:`)
    console.log(`  name: "${name}"`)
    console.log(`  code: "${code}"`)
    console.log(`  typeStr: "${typeStr}"`)
    console.log(`  description: "${description}"`)
    
    if (!name || !code) {
      errors.push(`第 ${i + 1} 行: 站点名称和代码不能为空`)
      continue
    }

    const type = typeMap[typeStr] || 'checkin'
    console.log(`parseStationsCSV - 转换后的 type: "${type}"`)

    // 优先使用 CSV 中的 position，否则按导入顺序计算
    let position: { x: number; y: number }
    if (posX !== undefined && posX !== '' && posY !== undefined && posY !== '') {
      const x = parseInt(posX, 10)
      const y = parseInt(posY, 10)
      if (!isNaN(x) && !isNaN(y)) {
        position = { x, y }
      } else {
        position = { x: stations.length % 3, y: Math.floor(stations.length / 3) }
      }
    } else {
      position = { x: stations.length % 3, y: Math.floor(stations.length / 3) }
    }

    stations.push({
      name,
      code,
      type,
      description: description || '',
      position,
    })
  }

  console.log('parseStationsCSV - 最终结果:', stations.length, '个站点')
  return { stations, errors }
}

// 导入用户模板
export function downloadUserTemplate(): boolean {
  try {
  // headers 与 parseUsersCSV 和 exportUsersCSV 完全对齐
  const headers = ['用户名', '密码', '姓名', '角色']
  const example = ['zhangsan', 'changeme', '张三', '普通用户']
  const csv = [headers.join(','), example.join(',')].join('\n')
  return downloadFile(csv, `用户导入模板.csv`, 'text/csv')
  } catch (err) {
    console.error('下载用户模板失败:', err)
    return false
  }
}

export function parseUsersCSV(content: string): { 
  users: Omit<User, 'id' | 'createdAt'>[]; 
  errors: string[] 
} {
  const rows = parseCSV(content)
  if (rows.length < 2) {
    return { users: [], errors: ['文件为空或格式不正确'] }
  }

  const roleMap: Record<string, UserRole> = {
    '管理员': 'admin',
    '普通用户': 'user'
  }

  const users: Omit<User, 'id' | 'createdAt'>[] = []
  const errors: string[] = []

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]
    // 允许 3 列（缺密码）或 4 列（完整）
    if (row.length < 3) {
      errors.push(`第 ${i + 1} 行: 数据列数不足，期望至少 3 列`)
      continue
    }

    const [username, password, name, roleStr] = row
    
    if (!username || !name) {
      errors.push(`第 ${i + 1} 行: 用户名和姓名不能为空`)
      continue
    }

    // 密码为空或占位符时，使用默认初始密码
    const finalPassword = (!password || password === '******' || password === 'changeme') 
      ? 'changeme' 
      : password

    const role = roleMap[roleStr] || 'user'

    users.push({
      username,
      password: finalPassword,
      name,
      role,
    })
  }

  return { users, errors }
}

// 导出用户
export function exportUsersCSV(users: User[]): boolean {
  try {
  // headers 与 downloadUserTemplate / parseUsersCSV 完全对齐
  const headers = ['用户名', '密码', '姓名', '角色']
  
  const rows = users.map(user => {
    return [
      escapeCSV(user.username),
      escapeCSV(''), // 密码列留空（安全考虑，不导出密码）
      escapeCSV(user.name),
      escapeCSV(user.role === 'admin' ? '管理员' : '普通用户'),
    ].join(',')
  })

  const csv = [headers.join(','), ...rows].join('\n')
  return downloadFile(csv, `用户列表_${new Date().toLocaleDateString('zh-CN')}.csv`, 'text/csv')
  } catch (err) {
    console.error('导出用户列表失败:', err)
    return false
  }
}
