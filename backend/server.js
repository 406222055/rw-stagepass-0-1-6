const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const PORT = Number(process.env.PORT || 4182);
const DATA_FILE = path.join(__dirname, 'data', 'store.json');
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');

const defaultStore = {
  venues: [
    { id: 'ven-blackbox', name: '黑盒剧场', type: '剧场', capacity: 120, baseRent: 1800, manager: '周启明' },
    { id: 'ven-livehall', name: '小厅 Livehouse', type: '演出厅', capacity: 220, baseRent: 2600, manager: '唐若琳' },
    { id: 'ven-gallery', name: '白墙展厅', type: '展览空间', capacity: 80, baseRent: 1200, manager: '梁知行' }
  ],
  channels: [
    { id: 'cha-onsite', name: '现场', feeType: 'rate', feeValue: 0, note: '线下现场售票，无渠道手续费' },
    { id: 'cha-miniapp', name: '小程序', feeType: 'rate', feeValue: 0.02, note: '自有小程序渠道，手续费 2%' },
    { id: 'cha-partner', name: '合作方', feeType: 'rate', feeValue: 0.08, note: '第三方合作渠道，手续费 8%' },
    { id: 'cha-phone', name: '电话预留', feeType: 'fixed', feeValue: 2, note: '电话预留渠道，每单固定 2 元' }
  ],
  performances: [],
  orders: [],
  settlements: []
};

const statusLabels = {
  planned: '待开售',
  selling: '售票中',
  locked: '已锁场',
  finished: '已结束',
  cancelled: '已取消',
  settled: '已结算'
};

function ensureStore() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(defaultStore, null, 2));
  }
}

function migrateStore(store) {
  let changed = false;

  for (const order of store.orders) {
    if (!order.channelId && order.channel) {
      const channel = store.channels.find(ch => ch.name === order.channel);
      if (channel) {
        order.channelId = channel.id;
        changed = true;
      }
    }
  }

  for (const settlement of store.settlements) {
    if (settlement.channelBreakdown) {
      for (const entry of settlement.channelBreakdown) {
        if (!entry.channelId && entry.channelName) {
          const channel = store.channels.find(ch => ch.name === entry.channelName);
          if (channel) {
            entry.channelId = channel.id;
            changed = true;
          }
        }
        if (entry.ticketCount === undefined) {
          entry.ticketCount = entry.orderCount || 0;
          changed = true;
        }
        if (entry.channelPayable === undefined) {
          entry.channelPayable = entry.channelFee || 0;
          changed = true;
        }
        if (entry.channelPayable !== entry.channelFee) {
          const expected = Math.round((entry.channelFee || 0) * 100) / 100;
          const actual = Math.round(entry.channelPayable * 100) / 100;
          if (actual !== expected) {
            entry.channelPayable = expected;
            changed = true;
          }
        }
        if (!entry.channelName && entry.channelId) {
          const channel = store.channels.find(ch => ch.id === entry.channelId);
          if (channel) {
            entry.channelName = channel.name;
            changed = true;
          }
        }
      }
    }
  }

  if (changed) {
    writeStore(store);
  }
  return store;
}

function readStore() {
  ensureStore();
  const store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  return migrateStore(store);
}

function writeStore(store) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error('请求内容过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error('JSON 格式不正确'));
      }
    });
  });
}

function requireFields(payload, fields) {
  const missing = fields.filter(field => !String(payload[field] || '').trim());
  if (missing.length) {
    throw new Error(`缺少必填字段：${missing.join(', ')}`);
  }
}

function asNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function validateChannelData(channel) {
  const errors = [];
  if (!channel || typeof channel !== 'object') {
    errors.push('渠道数据格式不正确');
    return errors;
  }
  if (!channel.id || typeof channel.id !== 'string') {
    errors.push('渠道ID格式不正确');
  }
  if (!channel.name || typeof channel.name !== 'string' || !channel.name.trim()) {
    errors.push('渠道名称不能为空');
  }
  if (!['rate', 'fixed'].includes(channel.feeType)) {
    errors.push('费率类型必须是 rate 或 fixed');
  }
  if (typeof channel.feeValue !== 'number' || !Number.isFinite(channel.feeValue)) {
    errors.push('费率值必须是数字');
  }
  if (channel.feeType === 'rate' && (channel.feeValue < 0 || channel.feeValue > 1)) {
    errors.push('比例费率必须在 0 到 1 之间');
  }
  if (channel.feeType === 'fixed' && channel.feeValue < 0) {
    errors.push('固定费用不能为负数');
  }
  return errors;
}

function overlaps(leftStart, leftEnd, rightStart, rightEnd) {
  return new Date(leftStart) < new Date(rightEnd) && new Date(rightStart) < new Date(leftEnd);
}

function getVenue(store, venueId) {
  return store.venues.find(item => item.id === venueId);
}

function assertValidWindow(startAt, endAt) {
  if (!startAt || !endAt || Number.isNaN(new Date(startAt).getTime()) || Number.isNaN(new Date(endAt).getTime())) {
    throw new Error('演出时间不正确');
  }
  if (new Date(endAt) <= new Date(startAt)) {
    throw new Error('结束时间必须晚于开始时间');
  }
}

function findScheduleConflict(store, venueId, startAt, endAt, excludeId) {
  return store.performances.find(item => {
    if (item.id === excludeId || item.venueId !== venueId || item.status === 'cancelled') {
      return false;
    }
    return overlaps(startAt, endAt, item.startAt, item.endAt);
  });
}

function buildPerformanceView(store, performance) {
  const venue = getVenue(store, performance.venueId);
  const orders = store.orders.filter(item => item.performanceId === performance.id);
  const settlement = store.settlements.find(item => item.performanceId === performance.id);
  const ticketTotal = performance.ticketTypes.reduce((sum, item) => sum + item.total, 0);
  const soldTotal = performance.ticketTypes.reduce((sum, item) => sum + item.sold, 0);
  const checkedInTotal = performance.ticketTypes.reduce((sum, item) => sum + item.checkedIn, 0);
  const revenue = orders
    .filter(item => item.status === 'paid')
    .reduce((sum, item) => sum + item.amount, 0);

  return {
    ...performance,
    venue,
    statusLabel: statusLabels[performance.status] || performance.status,
    ticketTotal,
    soldTotal,
    checkedInTotal,
    revenue,
    remaining: Math.max(0, ticketTotal - soldTotal),
    orders,
    channelBreakdown: performance.settlementStatus === 'settled' && settlement?.channelBreakdown
      ? settlement.channelBreakdown
      : buildChannelBreakdown(store, performance.id),
    settlement
  };
}

function getDashboard(store) {
  const performances = store.performances
    .map(item => buildPerformanceView(store, item))
    .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
  const active = performances.filter(item => !['cancelled', 'settled'].includes(item.status));
  const revenue = performances.reduce((sum, item) => sum + item.revenue, 0);
  const pendingCheckin = performances.reduce((sum, item) => sum + Math.max(0, item.soldTotal - item.checkedInTotal), 0);

  return {
    stats: {
      totalPerformances: performances.length,
      selling: performances.filter(item => item.status === 'selling').length,
      revenue,
      pendingCheckin
    },
    venues: store.venues,
    channels: listChannels(store),
    statuses: statusLabels,
    performances,
    activePerformances: active,
    orders: store.orders
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(order => {
        const performance = store.performances.find(item => item.id === order.performanceId);
        const ticketType = performance?.ticketTypes.find(item => item.id === order.ticketTypeId);
        return { ...order, performanceTitle: performance?.title || '', ticketTypeName: ticketType?.name || '' };
      }),
    settlements: store.settlements
  };
}

function normalizeTicketTypes(payload, venue) {
  const rows = Array.isArray(payload.ticketTypes) ? payload.ticketTypes : [];
  const ticketTypes = rows
    .map(item => ({
      id: `tic-${randomUUID()}`,
      name: String(item.name || '').trim(),
      price: asNumber(item.price),
      total: Math.max(0, Math.floor(asNumber(item.total))),
      sold: 0,
      checkedIn: 0
    }))
    .filter(item => item.name && item.total > 0);

  if (!ticketTypes.length) {
    throw new Error('至少需要配置一个可售票种');
  }

  const total = ticketTypes.reduce((sum, item) => sum + item.total, 0);
  if (total > venue.capacity) {
    throw new Error(`票量不能超过场地容量 ${venue.capacity}`);
  }

  return ticketTypes;
}

function createPerformance(store, payload) {
  requireFields(payload, ['title', 'category', 'organizer', 'contactName', 'contactPhone', 'venueId', 'startAt', 'endAt']);
  assertValidWindow(payload.startAt, payload.endAt);

  const venue = getVenue(store, payload.venueId);
  if (!venue) {
    throw new Error('场地不存在');
  }

  const conflict = findScheduleConflict(store, venue.id, payload.startAt, payload.endAt);
  if (conflict) {
    throw new Error(`档期冲突：${conflict.title}`);
  }

  const now = new Date().toISOString();
  const performance = {
    id: `per-${randomUUID()}`,
    venueId: venue.id,
    title: payload.title.trim(),
    category: payload.category.trim(),
    organizer: payload.organizer.trim(),
    contactName: payload.contactName.trim(),
    contactPhone: payload.contactPhone.trim(),
    startAt: payload.startAt,
    endAt: payload.endAt,
    status: payload.status === 'planned' ? 'planned' : 'selling',
    settlementStatus: 'open',
    notes: String(payload.notes || '').trim(),
    createdAt: now,
    updatedAt: now,
    ticketTypes: normalizeTicketTypes(payload, venue)
  };

  store.performances.push(performance);
  return buildPerformanceView(store, performance);
}

function createOrder(store, payload) {
  requireFields(payload, ['performanceId', 'ticketTypeId', 'buyerName', 'buyerPhone', 'channelId', 'quantity']);
  const performance = store.performances.find(item => item.id === payload.performanceId);
  if (!performance) {
    throw new Error('场次不存在');
  }
  if (!['planned', 'selling', 'locked'].includes(performance.status)) {
    throw new Error('当前场次不能售票');
  }
  const ticketType = performance.ticketTypes.find(item => item.id === payload.ticketTypeId);
  if (!ticketType) {
    throw new Error('票种不存在');
  }
  const channel = getChannel(store, payload.channelId);
  if (!channel) {
    throw new Error('渠道不存在');
  }
  const quantity = Math.max(1, Math.floor(asNumber(payload.quantity, 1)));
  const available = ticketType.total - ticketType.sold;
  if (quantity > available) {
    throw new Error(`余票不足，当前剩余 ${available} 张`);
  }

  ticketType.sold += quantity;
  if (performance.status === 'planned') {
    performance.status = 'selling';
  }
  performance.updatedAt = new Date().toISOString();

  const order = {
    id: `ord-${randomUUID()}`,
    performanceId: performance.id,
    ticketTypeId: ticketType.id,
    buyerName: payload.buyerName.trim(),
    buyerPhone: payload.buyerPhone.trim(),
    channelId: channel.id,
    channel: channel.name,
    channelFeeType: channel.feeType,
    channelFeeValue: channel.feeValue,
    quantity,
    checkedIn: 0,
    amount: ticketType.price * quantity,
    status: 'paid',
    checkCode: `SP-${String(store.orders.length + 2401).padStart(4, '0')}`,
    createdAt: new Date().toISOString()
  };
  store.orders.push(order);
  return order;
}

function checkInOrder(store, orderId, payload) {
  const order = store.orders.find(item => item.id === orderId);
  if (!order) {
    throw new Error('订单不存在');
  }
  const performance = store.performances.find(item => item.id === order.performanceId);
  const ticketType = performance?.ticketTypes.find(item => item.id === order.ticketTypeId);
  if (!performance || !ticketType) {
    throw new Error('订单关联的场次或票种不存在');
  }

  const remaining = order.quantity - order.checkedIn;
  const quantity = Math.max(1, Math.floor(asNumber(payload.quantity, remaining || 1)));
  if (remaining <= 0) {
    throw new Error('该订单已全部核销');
  }
  if (quantity > remaining) {
    throw new Error(`最多还能核销 ${remaining} 张`);
  }

  order.checkedIn += quantity;
  ticketType.checkedIn += quantity;
  performance.updatedAt = new Date().toISOString();

  if (payload.operator) {
    order.lastOperator = String(payload.operator).trim();
  }
  return order;
}

function updatePerformanceStatus(store, performanceId, payload) {
  const performance = store.performances.find(item => item.id === performanceId);
  if (!performance) {
    throw new Error('场次不存在');
  }
  const nextStatus = String(payload.status || '').trim();
  if (!statusLabels[nextStatus]) {
    throw new Error('状态不正确');
  }
  performance.status = nextStatus;
  performance.updatedAt = new Date().toISOString();
  return buildPerformanceView(store, performance);
}

function getChannel(store, channelId) {
  return store.channels.find(item => item.id === channelId);
}

function listChannels(store) {
  return store.channels
    .slice()
    .filter(channel => {
      const errors = validateChannelData(channel);
      if (errors.length > 0) {
        console.warn('渠道数据校验失败，已过滤:', channel.id, errors);
        return false;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

function createChannel(store, payload) {
  requireFields(payload, ['name', 'feeType']);
  const name = String(payload.name || '').trim();
  const feeType = String(payload.feeType || '').trim();
  if (!['rate', 'fixed'].includes(feeType)) {
    throw new Error('费率类型不正确，只能是 rate 或 fixed');
  }
  const feeValue = asNumber(payload.feeValue, 0);
  if (feeType === 'rate' && (feeValue < 0 || feeValue > 1)) {
    throw new Error('比例费率必须在 0 到 1 之间');
  }
  if (feeType === 'fixed' && feeValue < 0) {
    throw new Error('固定费用不能为负数');
  }
  if (store.channels.some(item => item.name === name)) {
    throw new Error('渠道名称已存在');
  }

  const channel = {
    id: `cha-${randomUUID()}`,
    name,
    feeType,
    feeValue,
    note: String(payload.note || '').trim()
  };
  store.channels.push(channel);
  return channel;
}

function updateChannel(store, channelId, payload) {
  const channel = getChannel(store, channelId);
  if (!channel) {
    throw new Error('渠道不存在');
  }
  const name = String(payload.name || channel.name).trim();
  const feeType = String(payload.feeType || channel.feeType).trim();
  if (!['rate', 'fixed'].includes(feeType)) {
    throw new Error('费率类型不正确');
  }
  const feeValue = payload.feeValue !== undefined ? asNumber(payload.feeValue, 0) : channel.feeValue;
  if (feeType === 'rate' && (feeValue < 0 || feeValue > 1)) {
    throw new Error('比例费率必须在 0 到 1 之间');
  }
  if (feeType === 'fixed' && feeValue < 0) {
    throw new Error('固定费用不能为负数');
  }
  if (name !== channel.name && store.channels.some(item => item.name === name && item.id !== channelId)) {
    throw new Error('渠道名称已存在');
  }

  if (name !== channel.name) {
    const unsettledExists = store.orders.some(order => {
      if (order.channelId !== channel.id && order.channel !== channel.name) return false;
      const performance = store.performances.find(p => p.id === order.performanceId);
      return performance && performance.settlementStatus !== 'settled';
    });
    if (unsettledExists) {
      throw new Error('该渠道存在未结算订单，不能修改渠道名称');
    }
  }

  const feeChanged = feeType !== channel.feeType || feeValue !== channel.feeValue;

  const affectedPerformances = [];
  if (feeChanged) {
    const channelOrders = store.orders.filter(order =>
      (order.channelId === channel.id || order.channel === channel.name) && order.status === 'paid'
    );
    const performanceIds = new Set(channelOrders.map(o => o.performanceId));
    for (const pid of performanceIds) {
      const performance = store.performances.find(p => p.id === pid);
      if (performance && performance.settlementStatus !== 'settled') {
        affectedPerformances.push({
          id: performance.id,
          title: performance.title,
          status: performance.status
        });
      }
    }
  }

  channel.name = name;
  channel.feeType = feeType;
  channel.feeValue = feeValue;
  if (payload.note !== undefined) {
    channel.note = String(payload.note || '').trim();
  }

  return {
    ...channel,
    feeChanged,
    affectedPerformances
  };
}

function deleteChannel(store, channelId) {
  const index = store.channels.findIndex(item => item.id === channelId);
  if (index < 0) {
    throw new Error('渠道不存在');
  }
  const channel = store.channels[index];
  const hasOrders = store.orders.some(item => item.channelId === channel.id || item.channel === channel.name);
  if (hasOrders) {
    throw new Error('该渠道已有订单记录，无法删除');
  }
  store.channels.splice(index, 1);
  return { deleted: true };
}

function calcChannelFee(channel, amount, ticketCount) {
  if (!channel) return 0;
  if (channel.feeType === 'rate') {
    return Math.round(amount * channel.feeValue * 100) / 100;
  }
  return Math.round(channel.feeValue * ticketCount * 100) / 100;
}

function buildChannelBreakdown(store, performanceId) {
  const orders = store.orders.filter(item => item.performanceId === performanceId && item.status === 'paid');
  const byChannel = new Map();

  for (const order of orders) {
    const key = order.channelId || order.channel;
    if (!byChannel.has(key)) {
      byChannel.set(key, {
        channelId: key,
        channelName: order.channel,
        orderCount: 0,
        ticketCount: 0,
        grossAmount: 0
      });
    }
    const entry = byChannel.get(key);
    entry.orderCount += 1;
    entry.ticketCount += order.quantity;
    entry.grossAmount = Math.round((entry.grossAmount + order.amount) * 100) / 100;
  }

  const breakdown = [];
  for (const entry of byChannel.values()) {
    const channel = entry.channelId
      ? getChannel(store, entry.channelId)
      : store.channels.find(item => item.name === entry.channelName);
    const channelFee = calcChannelFee(channel, entry.grossAmount, entry.ticketCount);
    const snapshot = channel
      ? { channelId: channel.id, channelName: channel.name, feeType: channel.feeType, feeValue: channel.feeValue }
      : { channelName: entry.channelName, feeType: 'rate', feeValue: 0 };

    breakdown.push({
      ...entry,
      ...snapshot,
      channelFee,
      platformShare: Math.round((entry.grossAmount - channelFee) * 100) / 100,
      channelPayable: Math.round(channelFee * 100) / 100
    });
  }

  return breakdown.sort((a, b) => b.grossAmount - a.grossAmount);
}

function settlePerformance(store, performanceId, payload) {
  const performance = store.performances.find(item => item.id === performanceId);
  if (!performance) {
    throw new Error('场次不存在');
  }
  const existing = store.settlements.find(item => item.performanceId === performance.id);
  if (existing) {
    throw new Error('该场次已结算');
  }

  const venue = getVenue(store, performance.venueId);
  const grossRevenue = store.orders
    .filter(item => item.performanceId === performance.id && item.status === 'paid')
    .reduce((sum, item) => sum + item.amount, 0);
  const venueFee = asNumber(payload.venueFee, venue?.baseRent || 0);

  const channelBreakdown = buildChannelBreakdown(store, performance.id);
  const totalChannelFee = channelBreakdown.reduce((sum, item) => sum + item.channelFee, 0);

  const serviceFee = Math.round(grossRevenue * 0.06);
  const payoutAmount = Math.max(0, grossRevenue - venueFee - serviceFee - totalChannelFee);

  const settlement = {
    id: `set-${randomUUID()}`,
    performanceId: performance.id,
    grossRevenue,
    venueFee,
    serviceFee,
    totalChannelFee: Math.round(totalChannelFee * 100) / 100,
    channelBreakdown,
    payoutAmount,
    status: 'settled',
    note: String(payload.note || '').trim(),
    settledAt: new Date().toISOString()
  };

  store.settlements.push(settlement);
  performance.status = 'settled';
  performance.settlementStatus = 'settled';
  performance.updatedAt = new Date().toISOString();
  return settlement;
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requestedPath = url.pathname === '/' ? '/index.html' : url.pathname;
  const filePath = path.normalize(path.join(FRONTEND_DIR, requestedPath));

  if (!filePath.startsWith(FRONTEND_DIR)) {
    sendError(res, 403, '禁止访问');
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendError(res, 404, '文件不存在');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentTypes = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8'
    };
    res.writeHead(200, { 'Content-Type': contentTypes[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

async function handleApi(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const store = readStore();

  try {
    if (req.method === 'GET' && url.pathname === '/api/dashboard') {
      sendJson(res, 200, getDashboard(store));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/channels') {
      sendJson(res, 200, listChannels(store));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/channels') {
      const payload = await readBody(req);
      const channel = createChannel(store, payload);
      writeStore(store);
      sendJson(res, 201, channel);
      return;
    }

    const channelMatch = url.pathname.match(/^\/api\/channels\/([^/]+)$/);
    if (channelMatch) {
      const channelId = channelMatch[1];
      if (req.method === 'PUT') {
        const payload = await readBody(req);
        const channel = updateChannel(store, channelId, payload);
        writeStore(store);
        sendJson(res, 200, channel);
        return;
      }
      if (req.method === 'DELETE') {
        deleteChannel(store, channelId);
        writeStore(store);
        sendJson(res, 200, { deleted: true });
        return;
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/performances') {
      const payload = await readBody(req);
      const performance = createPerformance(store, payload);
      writeStore(store);
      sendJson(res, 201, performance);
      return;
    }

    const statusMatch = url.pathname.match(/^\/api\/performances\/([^/]+)\/status$/);
    if (req.method === 'PATCH' && statusMatch) {
      const payload = await readBody(req);
      const performance = updatePerformanceStatus(store, statusMatch[1], payload);
      writeStore(store);
      sendJson(res, 200, performance);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/orders') {
      const payload = await readBody(req);
      const order = createOrder(store, payload);
      writeStore(store);
      sendJson(res, 201, order);
      return;
    }

    const checkinMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/checkin$/);
    if (req.method === 'POST' && checkinMatch) {
      const payload = await readBody(req);
      const order = checkInOrder(store, checkinMatch[1], payload);
      writeStore(store);
      sendJson(res, 200, order);
      return;
    }

    const settlePreviewMatch = url.pathname.match(/^\/api\/performances\/([^/]+)\/settle-preview$/);
    if (req.method === 'GET' && settlePreviewMatch) {
      const performance = store.performances.find(item => item.id === settlePreviewMatch[1]);
      if (!performance) {
        sendError(res, 404, '场次不存在');
        return;
      }
      const existing = store.settlements.find(item => item.performanceId === performance.id);
      if (existing) {
        sendJson(res, 200, { settled: true, settlement: existing });
        return;
      }
      const venue = getVenue(store, performance.venueId);
      const grossRevenue = store.orders
        .filter(item => item.performanceId === performance.id && item.status === 'paid')
        .reduce((sum, item) => sum + item.amount, 0);
      const channelBreakdown = buildChannelBreakdown(store, performance.id);
      const totalChannelFee = channelBreakdown.reduce((sum, item) => sum + item.channelFee, 0);
      const serviceFee = Math.round(grossRevenue * 0.06);
      const venueFee = venue?.baseRent || 0;
      const payoutAmount = Math.max(0, grossRevenue - venueFee - serviceFee - totalChannelFee);
      sendJson(res, 200, {
        settled: false,
        grossRevenue,
        venueFee,
        serviceFee,
        totalChannelFee: Math.round(totalChannelFee * 100) / 100,
        channelBreakdown,
        payoutAmount
      });
      return;
    }

    const settleMatch = url.pathname.match(/^\/api\/performances\/([^/]+)\/settle$/);
    if (req.method === 'POST' && settleMatch) {
      const payload = await readBody(req);
      const settlement = settlePerformance(store, settleMatch[1], payload);
      writeStore(store);
      sendJson(res, 201, settlement);
      return;
    }

    sendError(res, 404, '接口不存在');
  } catch (error) {
    sendError(res, 400, error.message);
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    handleApi(req, res);
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`rw-stagepass running at http://localhost:${PORT}`);
});
