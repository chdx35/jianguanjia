const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const os = require('os');
const app = express();
const DATA_FILE = path.join(__dirname, 'data.json');
const PORT = process.env.PORT || 3000;

// Get local network IP
function getLocalIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ========== 数据层 ==========

function loadData() {
  if (!fs.existsSync(DATA_FILE)) {
    const defaultData = {
      users: [
        {
          id: 'admin',
          name: '运营者',
          phone: 'admin',
          password: 'admin888',
          role: 'admin',
          status: 'approved'
        }
      ],
      tasks: [],
      attendance: [],
      settlements: []
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(defaultData, null, 2));
    return defaultData;
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 8);
}

// Simple token-based auth
const tokens = {};

function authMiddleware(req, res, next) {
  const token = req.headers['x-auth-token'];
  if (!token || !tokens[token]) {
    return res.status(401).json({ error: '请先登录' });
  }
  req.user = tokens[token];
  req.data = loadData();
  req.saveData = () => saveData(req.data);
  next();
}

// ========== 认证 API ==========

// 登录
app.post('/api/login', (req, res) => {
  const { phone, password } = req.body;
  const data = loadData();
  const user = data.users.find(u => u.phone === phone && u.password === password);
  if (!user) {
    return res.status(401).json({ error: '手机号或密码错误' });
  }
  if (user.role === 'worker' && user.status !== 'approved') {
    return res.status(403).json({ error: '账号尚未通过确认，请联系运营者' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  tokens[token] = { id: user.id, role: user.role };
  res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      phone: user.phone,
      role: user.role,
      status: user.status,
      type: user.type,
      idCard: user.idCard,
      bankCard: user.bankCard,
      bankName: user.bankName
    }
  });
});

// 合作人员注册
app.post('/api/register', (req, res) => {
  const { name, phone, password, idCard, bankCard, bankName, type } = req.body;
  const data = loadData();

  if (!name || !phone || !password) {
    return res.status(400).json({ error: '姓名、手机号和密码为必填项' });
  }

  if (data.users.find(u => u.phone === phone)) {
    return res.status(400).json({ error: '该手机号已被注册' });
  }

  const newUser = {
    id: genId(),
    name,
    phone,
    password,
    idCard: idCard || '',
    bankCard: bankCard || '',
    bankName: bankName || '',
    type: type || '其他',
    role: 'worker',
    status: 'pending',
    createdAt: new Date().toISOString()
  };

  data.users.push(newUser);
  saveData(data);
  res.json({ success: true, message: '注册成功，请等待运营者确认' });
});

// ========== 运营者：人员信息 ==========

// 获取所有合作人员
app.get('/api/workers', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const workers = req.data.users
    .filter(u => u.role === 'worker')
    .map(u => ({
      id: u.id,
      name: u.name,
      phone: u.phone,
      idCard: u.idCard,
      bankCard: u.bankCard,
      bankName: u.bankName,
      type: u.type,
      status: u.status,
      createdAt: u.createdAt
    }));
  res.json(workers);
});

// 确认人员
app.put('/api/workers/:id/approve', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const { status } = req.body; // 'approved' | 'rejected'
  const user = req.data.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  user.status = status;
  saveData(req.data);
  res.json({ success: true });
});

// 删除人员
app.delete('/api/workers/:id', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  req.data.users = req.data.users.filter(u => u.id !== req.params.id);
  saveData(req.data);
  res.json({ success: true });
});

// ========== 任务管理 ==========

// 创建任务
app.post('/api/tasks', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const { title, type, startDate, endDate, location, description, rate } = req.body;
  if (!title || !type || !startDate || !endDate) {
    return res.status(400).json({ error: '标题、类型、起止日期为必填项' });
  }
  const task = {
    id: genId(),
    title,
    type, // 保洁/地推/助教/其他
    startDate,
    endDate,
    location: location || '',
    description: description || '',
    rate: rate || 0, // 时薪/日薪
    assignedWorkers: [],
    status: 'active',
    createdAt: new Date().toISOString()
  };
  req.data.tasks.push(task);
  saveData(req.data);
  res.json(task);
});

// 获取任务列表
app.get('/api/tasks', authMiddleware, (req, res) => {
  let tasks;
  if (req.user.role === 'admin') {
    tasks = req.data.tasks;
  } else {
    // 合作人员只能看安排给他的任务
    tasks = req.data.tasks.filter(t => t.assignedWorkers.includes(req.user.id));
  }
  res.json(tasks);
});

// 更新任务
app.put('/api/tasks/:id', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const task = req.data.tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  Object.assign(task, req.body);
  saveData(req.data);
  res.json(task);
});

// 删除任务
app.delete('/api/tasks/:id', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  req.data.tasks = req.data.tasks.filter(t => t.id !== req.params.id);
  saveData(req.data);
  res.json({ success: true });
});

// 安排人员到任务
app.post('/api/tasks/:id/assign', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const task = req.data.tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  task.assignedWorkers = req.body.workerIds || [];
  saveData(req.data);
  res.json(task);
});

// ========== 签到签退（工时记录） ==========

// 签到（开始工时）
app.post('/api/attendance/checkin', authMiddleware, (req, res) => {
  if (req.user.role !== 'worker') {
    return res.status(403).json({ error: '仅合作人员可进行工时记录' });
  }
  const { taskId, photo, location } = req.body;
  if (!taskId) return res.status(400).json({ error: '请选择任务' });

  const task = req.data.tasks.find(t => t.id === taskId);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (!task.assignedWorkers.includes(req.user.id)) {
    return res.status(403).json({ error: '您未被安排到此任务' });
  }

  // 检查是否在任务日期范围内
  const today = new Date().toISOString().split('T')[0];
  if (today < task.startDate || today > task.endDate) {
    return res.status(400).json({ error: '当前日期不在任务周期内' });
  }

  // 检查是否有未签退的任务
  const hasOpen = req.data.attendance.find(
    a => a.workerId === req.user.id && a.taskId === taskId && !a.checkOutTime
  );
  if (hasOpen) {
    return res.status(400).json({ error: '您还有未签退的任务，请先签退' });
  }

  const record = {
    id: genId(),
    workerId: req.user.id,
    taskId,
    checkInTime: new Date().toISOString(),
    checkOutTime: null,
    checkInPhoto: photo || '',
    checkOutPhoto: '',
    checkInLocation: location || '',
    checkOutLocation: '',
    status: 'pending'
  };
  req.data.attendance.push(record);
  saveData(req.data);
  res.json(record);
});

// 签退（结束工时）
app.post('/api/attendance/checkout', authMiddleware, (req, res) => {
  if (req.user.role !== 'worker') {
    return res.status(403).json({ error: '仅合作人员可进行工时记录' });
  }
  const { taskId, photo, location } = req.body;

  const record = req.data.attendance.find(
    a => a.workerId === req.user.id && a.taskId === taskId && !a.checkOutTime
  );
  if (!record) {
    return res.status(400).json({ error: '未找到签到记录' });
  }

  record.checkOutTime = new Date().toISOString();
  record.checkOutPhoto = photo || '';
  record.checkOutLocation = location || '';
  saveData(req.data);
  res.json(record);
});

// 获取工时记录
app.get('/api/attendance', authMiddleware, (req, res) => {
  const { startDate, endDate, status } = req.query;
  let records = req.data.attendance;

  if (req.user.role === 'worker') {
    records = records.filter(a => a.workerId === req.user.id);
  }

  if (startDate) {
    records = records.filter(a => a.checkInTime >= startDate);
  }
  if (endDate) {
    records = records.filter(a => a.checkInTime <= endDate + 'T23:59:59');
  }
  if (status) {
    records = records.filter(a => a.status === status);
  }

  // Enrich with worker and task info
  const enriched = records.map(r => {
    const worker = req.data.users.find(u => u.id === r.workerId);
    const task = req.data.tasks.find(t => t.id === r.taskId);
    return {
      ...r,
      workerName: worker ? worker.name : '',
      workerPhone: worker ? worker.phone : '',
      taskTitle: task ? task.title : '',
      taskType: task ? task.type : ''
    };
  });

  res.json(enriched);
});

// 导出工时CSV
app.get('/api/attendance/export/csv', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const { startDate, endDate } = req.query;
  let records = req.data.attendance;

  if (startDate) records = records.filter(a => a.checkInTime >= startDate);
  if (endDate) records = records.filter(a => a.checkInTime <= endDate + 'T23:59:59');

  const enriched = records.map(r => {
    const worker = req.data.users.find(u => u.id === r.workerId);
    const task = req.data.tasks.find(t => t.id === r.taskId);
    const checkIn = r.checkInTime ? new Date(r.checkInTime) : null;
    const checkOut = r.checkOutTime ? new Date(r.checkOutTime) : null;
    let hours = 0;
    if (checkIn && checkOut) {
      hours = ((checkOut - checkIn) / 3600000).toFixed(2);
    }
    return {
      姓名: worker ? worker.name : '',
      手机号: worker ? worker.phone : '',
      任务名称: task ? task.title : '',
      任务类型: task ? task.type : '',
      开始时间: r.checkInTime ? new Date(r.checkInTime).toLocaleString('zh-CN') : '',
      结束时间: r.checkOutTime ? new Date(r.checkOutTime).toLocaleString('zh-CN') : '',
      工时小时: hours,
      签到位置: r.checkInLocation || '',
      签退位置: r.checkOutLocation || '',
      核算状态: r.status === 'settled' ? '已核算' : '待核算'
    };
  });

  // Generate CSV with BOM for Excel compatibility
  const headers = ['姓名', '手机号', '任务名称', '任务类型', '开始时间', '结束时间', '工时(小时)', '签到位置', '签退位置', '核算状态'];
  const BOM = '\uFEFF';
  const csvLines = [BOM + headers.join(',')];
  enriched.forEach(row => {
    csvLines.push(headers.map(h => {
      const val = (row[h] || '').toString();
      return val.includes(',') || val.includes('"') || val.includes('\n')
        ? '"' + val.replace(/"/g, '""') + '"'
        : val;
    }).join(','));
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=attendance_' + new Date().toISOString().split('T')[0] + '.csv');
  res.send(csvLines.join('\n'));
});

// ========== 费用结算 ==========

// 创建费用结算单
app.post('/api/settlements', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const { workerId, amount, attendanceIds, note } = req.body;
  if (!workerId || !amount || !attendanceIds || attendanceIds.length === 0) {
    return res.status(400).json({ error: '参数不完整' });
  }

  const worker = req.data.users.find(u => u.id === workerId);
  if (!worker) return res.status(404).json({ error: '人员不存在' });

  // 收集工时明细
  const details = attendanceIds.map(aid => {
    const att = req.data.attendance.find(a => a.id === aid);
    if (!att) return null;
    const task = req.data.tasks.find(t => t.id === att.taskId);
    const checkIn = new Date(att.checkInTime);
    const checkOut = new Date(att.checkOutTime);
    const hours = ((checkOut - checkIn) / 3600000).toFixed(2);
    return {
      attendanceId: aid,
      taskName: task ? task.title : '',
      taskType: task ? task.type : '',
      date: att.checkInTime.split('T')[0],
      checkInTime: att.checkInTime,
      checkOutTime: att.checkOutTime,
      hours: parseFloat(hours)
    };
  }).filter(Boolean);

  const settlement = {
    id: genId(),
    workerId,
    workerName: worker.name,
    workerPhone: worker.phone,
    bankCard: worker.bankCard,
    bankName: worker.bankName,
    amount: parseFloat(amount),
    details,
    note: note || '',
    status: 'pending', // pending | paid
    createdAt: new Date().toISOString(),
    paidAt: null
  };

  req.data.settlements.push(settlement);

  // 标记对应工时记录为已核算
  attendanceIds.forEach(aid => {
    const att = req.data.attendance.find(a => a.id === aid);
    if (att) att.status = 'settled';
  });

  saveData(req.data);
  res.json(settlement);
});

// 获取费用结算单列表
app.get('/api/settlements', authMiddleware, (req, res) => {
  let settlements = req.data.settlements;
  if (req.user.role === 'worker') {
    settlements = settlements.filter(s => s.workerId === req.user.id);
  }
  res.json(settlements);
});

// 更新费用结算单状态
app.put('/api/settlements/:id', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const settlement = req.data.settlements.find(s => s.id === req.params.id);
  if (!settlement) return res.status(404).json({ error: '费用结算单不存在' });

  if (req.body.status === 'paid') {
    settlement.status = 'paid';
    settlement.paidAt = new Date().toISOString();
  }
  saveData(req.data);
  res.json(settlement);
});

// ========== 仪表盘 ==========

app.get('/api/dashboard', authMiddleware, (req, res) => {
  const data = req.data;

  if (req.user.role === 'admin') {
    const pendingWorkers = data.users.filter(u => u.role === 'worker' && u.status === 'pending').length;
    const approvedWorkers = data.users.filter(u => u.role === 'worker' && u.status === 'approved').length;
    const activeTasks = data.tasks.filter(t => t.status === 'active').length;
    const pendingAttendance = data.attendance.filter(a => a.status === 'pending').length;
    const pendingSettlements = data.settlements.filter(s => s.status === 'pending').reduce((sum, s) => sum + s.amount, 0);
    const paidSettlements = data.settlements.filter(s => s.status === 'paid').reduce((sum, s) => sum + s.amount, 0);

    res.json({
      pendingWorkers,
      approvedWorkers,
      activeTasks,
      pendingAttendance,
      pendingSettlements,
      paidSettlements
    });
  } else {
    // Worker dashboard: my tasks, this month's income
    const myTasks = data.tasks.filter(t => t.assignedWorkers.includes(req.user.id) && t.status === 'active').length;
    const mySettlements = data.settlements.filter(s => s.workerId === req.user.id);
    const totalEarned = mySettlements.reduce((sum, s) => sum + s.amount, 0);
    const pendingAmount = mySettlements.filter(s => s.status === 'pending').reduce((sum, s) => sum + s.amount, 0);

    res.json({
      myTasks,
      totalEarned,
      pendingAmount,
      settlementCount: mySettlements.length
    });
  }
});

// ========== 修改密码 ==========

app.put('/api/profile/password', authMiddleware, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  const user = req.data.users.find(u => u.id === req.user.id);
  if (!user || user.password !== oldPassword) {
    return res.status(400).json({ error: '原密码错误' });
  }
  user.password = newPassword;
  saveData(req.data);
  res.json({ success: true });
});

// ========== 管理者修改后台密码 ==========
app.put('/api/admin/password', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const { newPassword } = req.body;
  const admin = req.data.users.find(u => u.role === 'admin');
  if (admin) admin.password = newPassword;
  saveData(req.data);
  res.json({ success: true });
});

// ========== 数据备份 ==========
app.get('/api/backup', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权限' });
  }
  const data = loadData();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename=backup_' + new Date().toISOString().split('T')[0] + '.json');
  res.json(data);
});

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIP();
  console.log('============================================');
  console.log('  兼职管家服务器已启动');
  console.log('  本机访问: http://localhost:' + PORT);
  console.log('  手机/其他设备: http://' + ip + ':' + PORT);
  console.log('============================================');
  // Init data file
  loadData();
});
