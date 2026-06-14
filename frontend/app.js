const state = {
  dashboard: null,
  statusFilter: 'all',
  pendingAction: null
};

const money = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  maximumFractionDigits: 0
});

const moneyPrecise = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  minimumFractionDigits: 2
});

const elements = {
  refreshBtn: document.querySelector('#refreshBtn'),
  venueSelect: document.querySelector('#venueSelect'),
  statusFilter: document.querySelector('#statusFilter'),
  performanceForm: document.querySelector('#performanceForm'),
  formMessage: document.querySelector('#formMessage'),
  performanceList: document.querySelector('#performanceList'),
  orderList: document.querySelector('#orderList'),
  channelList: document.querySelector('#channelList'),
  settlementList: document.querySelector('#settlementList'),
  totalPerformances: document.querySelector('#totalPerformances'),
  sellingCount: document.querySelector('#sellingCount'),
  revenue: document.querySelector('#revenue'),
  pendingCheckin: document.querySelector('#pendingCheckin'),
  actionDialog: document.querySelector('#actionDialog'),
  actionForm: document.querySelector('#actionForm'),
  dialogTitle: document.querySelector('#dialogTitle'),
  dialogBody: document.querySelector('#dialogBody'),
  dialogSubmit: document.querySelector('#dialogSubmit')
};

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || '请求失败');
  }
  return data;
}

function formatDateTime(value) {
  if (!value) return '';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getBadgeClass(status) {
  if (status === 'settled' || status === 'finished') return 'done';
  if (status === 'planned' || status === 'locked') return 'warning';
  return '';
}

function formatFeeValue(channel) {
  if (!channel) return '—';
  if (channel.feeType === 'rate') {
    return (channel.feeValue * 100).toFixed(channel.feeValue % 1 === 0 ? 0 : 2) + '%';
  }
  return moneyPrecise.format(channel.feeValue) + '/张';
}

async function loadDashboard() {
  state.dashboard = await request('/api/dashboard');
  render();
}

function renderStats() {
  const stats = state.dashboard.stats;
  elements.totalPerformances.textContent = stats.totalPerformances;
  elements.sellingCount.textContent = stats.selling;
  elements.revenue.textContent = money.format(stats.revenue);
  elements.pendingCheckin.textContent = stats.pendingCheckin;
}

function renderVenueOptions() {
  elements.venueSelect.innerHTML = state.dashboard.venues
    .map(venue => `<option value="${venue.id}">${escapeHtml(venue.name)} · ${venue.capacity}人</option>`)
    .join('');
}

function renderStatusOptions() {
  const current = elements.statusFilter.value || 'all';
  elements.statusFilter.innerHTML = [
    '<option value="all">全部状态</option>',
    ...Object.entries(state.dashboard.statuses).map(([value, label]) => `<option value="${value}">${label}</option>`)
  ].join('');
  elements.statusFilter.value = current;
}

function renderChannelBreakdown(breakdown, isArchived) {
  if (!breakdown || !breakdown.length) {
    return '<div class="empty" style="padding:10px">暂无渠道数据</div>';
  }
  const totalGross = breakdown.reduce((sum, row) => sum + row.grossAmount, 0);
  const totalFee = breakdown.reduce((sum, row) => sum + row.channelFee, 0);
  const totalShare = breakdown.reduce((sum, row) => sum + row.platformShare, 0);
  const totalTickets = breakdown.reduce((sum, row) => sum + (row.ticketCount || 0), 0);
  const archivedBadge = isArchived
    ? '<span class="archive-badge" title="结算归档数据，费率修改不影响此数据">已归档</span>'
    : '<span class="preview-badge" title="预览数据，最终以结算时费率为准">预览</span>';

  return `
    <div class="breakdown-header">
      <span>渠道分账明细 ${archivedBadge}</span>
    </div>
    <table class="breakdown-table">
      <thead>
        <tr>
          <th>渠道</th>
          <th>订单数</th>
          <th>票数</th>
          <th>总金额</th>
          <th>费率</th>
          <th>渠道手续费</th>
          <th>应付渠道</th>
          <th>平台留存</th>
        </tr>
      </thead>
      <tbody>
        ${breakdown.map(row => `
          <tr>
            <td>${escapeHtml(row.channelName)}</td>
            <td>${row.orderCount}</td>
            <td>${row.ticketCount || 0}</td>
            <td>${moneyPrecise.format(row.grossAmount)}</td>
            <td>${row.feeType === 'rate' ? (row.feeValue * 100) + '%' : moneyPrecise.format(row.feeValue) + '/张'}</td>
            <td>${moneyPrecise.format(row.channelFee)}</td>
            <td>${moneyPrecise.format(row.channelPayable ?? (row.grossAmount - row.channelFee))}</td>
            <td>${moneyPrecise.format(row.platformShare)}</td>
          </tr>
        `).join('')}
        <tr class="breakdown-total">
          <td><strong>合计</strong></td>
          <td><strong>${breakdown.reduce((sum, row) => sum + row.orderCount, 0)}</strong></td>
          <td><strong>${totalTickets}</strong></td>
          <td><strong>${moneyPrecise.format(totalGross)}</strong></td>
          <td></td>
          <td><strong>${moneyPrecise.format(totalFee)}</strong></td>
          <td><strong>${moneyPrecise.format(totalFee)}</strong></td>
          <td><strong>${moneyPrecise.format(totalShare)}</strong></td>
        </tr>
      </tbody>
    </table>
  `;
}

function renderPerformances() {
  const performances = state.dashboard.performances.filter(item => {
    return state.statusFilter === 'all' || item.status === state.statusFilter;
  });

  if (!performances.length) {
    elements.performanceList.innerHTML = '<div class="empty">暂无排期</div>';
    return;
  }

  elements.performanceList.innerHTML = performances.map(item => {
    const hasBreakdown = item.channelBreakdown && item.channelBreakdown.length > 0;
    return `
    <article class="performance-card">
      <div class="card-head">
        <div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="meta">
            ${escapeHtml(item.venue?.name || '')} · ${formatDateTime(item.startAt)} - ${formatDateTime(item.endAt)}<br />
            ${escapeHtml(item.organizer)} · ${escapeHtml(item.contactName)} ${escapeHtml(item.contactPhone)}
          </p>
        </div>
        <span class="badge ${getBadgeClass(item.status)}">${escapeHtml(item.statusLabel)}</span>
      </div>
      <div class="ticket-meter">
        <span>票量<strong>${item.ticketTotal}</strong></span>
        <span>已售<strong>${item.soldTotal}</strong></span>
        <span>已核销<strong>${item.checkedInTotal}</strong></span>
        <span>票房<strong>${money.format(item.revenue)}</strong></span>
      </div>
      <div class="ticket-list">
        ${item.ticketTypes.map(ticket => `
          <span class="ticket-pill">${escapeHtml(ticket.name)} ${money.format(ticket.price)} · ${ticket.sold}/${ticket.total}</span>
        `).join('')}
      </div>
      ${hasBreakdown ? `
        <details class="channel-details" ${item.settlementStatus === 'settled' ? 'open' : ''}>
          <summary>渠道分账明细</summary>
          ${renderChannelBreakdown(item.channelBreakdown, item.settlementStatus === 'settled')}
        </details>
      ` : ''}
      <div class="card-actions">
        <button class="primary-btn" data-action="sell" data-id="${item.id}">售票</button>
        <button class="secondary-btn" data-action="finish" data-id="${item.id}">结束</button>
        <button class="secondary-btn" data-action="settle" data-id="${item.id}">结算</button>
        <button class="danger-btn" data-action="cancel" data-id="${item.id}">取消</button>
      </div>
    </article>
  `;
  }).join('');
}

function renderOrders() {
  if (!state.dashboard.orders.length) {
    elements.orderList.innerHTML = '<div class="empty">暂无订单</div>';
    return;
  }

  elements.orderList.innerHTML = state.dashboard.orders.slice(0, 6).map(order => {
    const remaining = order.quantity - order.checkedIn;
    return `
      <article class="order-card">
        <div class="order-head">
          <div>
            <strong>${escapeHtml(order.buyerName)} · ${escapeHtml(order.checkCode)}</strong>
            <p class="order-meta">
              ${escapeHtml(order.performanceTitle)} · ${escapeHtml(order.ticketTypeName)} · ${order.quantity}张 · ${money.format(order.amount)}<br />
              已核销 ${order.checkedIn}/${order.quantity} · ${escapeHtml(order.channel)}
            </p>
          </div>
          <button class="secondary-btn" data-action="checkin" data-id="${order.id}" ${remaining <= 0 ? 'disabled' : ''}>核销</button>
        </div>
      </article>
    `;
  }).join('');
}

function renderChannels() {
  const channels = state.dashboard.channels || [];
  if (!channels.length) {
    elements.channelList.innerHTML = '<div class="empty">暂无渠道</div>';
    return;
  }
  elements.channelList.innerHTML = channels.map(ch => `
    <article class="channel-card" data-channel-id="${ch.id}">
      <div class="channel-info">
        <strong>${escapeHtml(ch.name)}</strong>
        <span class="channel-fee">${formatFeeValue(ch)}</span>
        ${ch.note ? `<span class="channel-note">${escapeHtml(ch.note)}</span>` : ''}
      </div>
      <div class="channel-actions">
        <button class="secondary-btn" data-action="edit-channel" data-id="${ch.id}">编辑</button>
        <button class="danger-btn" data-action="delete-channel" data-id="${ch.id}">删除</button>
      </div>
    </article>
  `).join('');
}

function renderSettlements() {
  const settlements = state.dashboard.settlements || [];
  if (!settlements.length) {
    elements.settlementList.innerHTML = '<div class="empty">暂无结算记录</div>';
    return;
  }

  const performances = state.dashboard.performances || [];
  const getPerformance = (id) => performances.find(p => p.id === id);

  elements.settlementList.innerHTML = settlements
    .slice()
    .sort((a, b) => String(b.settledAt).localeCompare(String(a.settledAt)))
    .map(settlement => {
      const performance = getPerformance(settlement.performanceId);
      const breakdown = settlement.channelBreakdown || [];
      return `
        <article class="settlement-card">
          <div class="settlement-head">
            <div>
              <h3>${escapeHtml(performance?.title || '未知场次')}</h3>
              <p class="meta">
                结算时间：${formatDateTime(settlement.settledAt)}<br />
                ${settlement.note ? `备注：${escapeHtml(settlement.note)}` : ''}
              </p>
            </div>
            <span class="badge done">已结算</span>
          </div>
          <div class="settle-summary">
            <div class="settle-row"><span>票房总收入</span><strong>${moneyPrecise.format(settlement.grossRevenue)}</strong></div>
            <div class="settle-row"><span>场租</span><strong>-${moneyPrecise.format(settlement.venueFee)}</strong></div>
            <div class="settle-row"><span>服务费 (6%)</span><strong>-${moneyPrecise.format(settlement.serviceFee)}</strong></div>
            <div class="settle-row"><span>渠道手续费合计</span><strong>-${moneyPrecise.format(settlement.totalChannelFee || 0)}</strong></div>
            <div class="settle-row settle-total"><span>应付金额</span><strong>${moneyPrecise.format(settlement.payoutAmount)}</strong></div>
          </div>
          ${breakdown.length ? renderChannelBreakdown(breakdown, true) : ''}
        </article>
      `;
    }).join('');
}

function render() {
  if (!state.dashboard) return;
  renderStats();
  renderVenueOptions();
  renderStatusOptions();
  renderPerformances();
  renderOrders();
  renderChannels();
  renderSettlements();
}

function getTicketTypes(formData) {
  const names = formData.getAll('ticketName');
  const prices = formData.getAll('ticketPrice');
  const totals = formData.getAll('ticketTotal');
  return names.map((name, index) => ({
    name,
    price: Number(prices[index] || 0),
    total: Number(totals[index] || 0)
  })).filter(item => item.name && item.total > 0);
}

async function handlePerformanceSubmit(event) {
  event.preventDefault();
  elements.formMessage.textContent = '';
  const formData = new FormData(elements.performanceForm);
  const payload = Object.fromEntries(formData.entries());
  payload.ticketTypes = getTicketTypes(formData);

  try {
    await request('/api/performances', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    elements.performanceForm.reset();
    elements.performanceForm.ticketName[0].value = '普通票';
    elements.performanceForm.ticketPrice[0].value = '128';
    elements.performanceForm.ticketTotal[0].value = '80';
    elements.performanceForm.ticketName[1].value = '学生票';
    elements.performanceForm.ticketPrice[1].value = '88';
    elements.performanceForm.ticketTotal[1].value = '20';
    elements.formMessage.textContent = '已保存排期';
    await loadDashboard();
  } catch (error) {
    elements.formMessage.textContent = error.message;
  }
}

function findPerformance(id) {
  return state.dashboard.performances.find(item => item.id === id);
}

function findOrder(id) {
  return state.dashboard.orders.find(item => item.id === id);
}

function findChannel(id) {
  return (state.dashboard.channels || []).find(item => item.id === id);
}

function openSellDialog(performance) {
  const channels = state.dashboard.channels || [];
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request('/api/orders', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  elements.dialogTitle.textContent = '登记售票';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <input type="hidden" name="performanceId" value="${performance.id}" />
      <label>
        票种
        <select name="ticketTypeId">
          ${performance.ticketTypes.map(ticket => {
            const remain = ticket.total - ticket.sold;
            return `<option value="${ticket.id}" ${remain <= 0 ? 'disabled' : ''}>${escapeHtml(ticket.name)} · ${money.format(ticket.price)} · 余 ${remain}</option>`;
          }).join('')}
        </select>
      </label>
      <label>
        购票人
        <input name="buyerName" required placeholder="姓名" />
      </label>
      <label>
        联系电话
        <input name="buyerPhone" required placeholder="手机号" />
      </label>
      <label>
        数量
        <input name="quantity" type="number" min="1" step="1" value="1" required />
      </label>
      <label>
        渠道
        <select name="channelId">
          ${channels.map(ch => `<option value="${ch.id}">${escapeHtml(ch.name)}（${formatFeeValue(ch)}）</option>`).join('')}
        </select>
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

function openCheckinDialog(order) {
  const remaining = order.quantity - order.checkedIn;
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request(`/api/orders/${order.id}/checkin`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  elements.dialogTitle.textContent = '入场核销';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <label>
        核销数量
        <input name="quantity" type="number" min="1" max="${remaining}" step="1" value="${remaining}" required />
      </label>
      <label>
        操作人
        <input name="operator" value="前台" required />
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

async function openSettleDialog(performance) {
  let preview;
  try {
    preview = await request(`/api/performances/${performance.id}/settle-preview`);
  } catch (error) {
    alert('获取结算预览失败：' + error.message);
    return;
  }
  if (preview.settled) {
    alert('该场次已结算');
    return;
  }

  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request(`/api/performances/${performance.id}/settle`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  const breakdown = preview.channelBreakdown || [];
  const totalChannelFee = preview.totalChannelFee || 0;

  elements.dialogTitle.textContent = '结算场次';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <div class="settle-summary">
        <div class="settle-row"><span>票房总收入</span><strong>${moneyPrecise.format(preview.grossRevenue)}</strong></div>
        <div class="settle-row"><span>服务费 (6%)</span><strong>-${moneyPrecise.format(preview.serviceFee)}</strong></div>
        <div class="settle-row"><span>渠道手续费合计</span><strong>-${moneyPrecise.format(totalChannelFee)}</strong></div>
      </div>
      ${breakdown.length ? renderChannelBreakdown(breakdown, false) : ''}
      <label>
        场租
        <input name="venueFee" type="number" min="0" step="1" value="${preview.venueFee}" required />
      </label>
      <div class="settle-summary">
        <div class="settle-row settle-total"><span>应付金额</span><strong>${moneyPrecise.format(preview.payoutAmount)}</strong></div>
      </div>
      <label>
        结算备注
        <textarea name="note" rows="3" placeholder="扣费、补贴或线下约定"></textarea>
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

function openChannelDialog(existing) {
  const isEdit = !!existing;
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    const payload = Object.fromEntries(formData.entries());
    payload.feeValue = Number(payload.feeValue);
    let result;
    if (isEdit) {
      result = await request(`/api/channels/${existing.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
    } else {
      result = await request('/api/channels', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    }
    if (result && result.feeChanged && result.affectedPerformances && result.affectedPerformances.length > 0) {
      const perfList = result.affectedPerformances.map(p => `· ${escapeHtml(p.title)}`).join('\n');
      alert(`费率已更新。\n\n以下未结算场次将使用新费率计算：\n${perfList}\n\n已归档的结算记录不受影响。`);
    } else if (result && result.feeChanged) {
      alert('费率已更新。当前没有受影响的未结算场次。\n\n已归档的结算记录不受影响。');
    }
  };
  elements.dialogTitle.textContent = isEdit ? '编辑渠道' : '新增渠道';
  const warning = isEdit
    ? `<div class="dialog-warning">
        <strong>⚠️ 费率变更说明</strong>
        <p>修改费率后，仅<strong>未结算场次</strong>会使用新费率重新计算。<br />
        已完成结算归档的记录将<strong>保留原始拆分结果</strong>，不受影响。</p>
      </div>`
    : '';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      ${warning}
      <label>
        渠道名称
        <input name="name" required placeholder="例如：猫眼" value="${isEdit ? escapeHtml(existing.name) : ''}" />
      </label>
      <label>
        费率类型
        <select name="feeType">
          <option value="rate" ${isEdit && existing.feeType === 'rate' ? 'selected' : ''}>比例费率（按金额百分比）</option>
          <option value="fixed" ${isEdit && existing.feeType === 'fixed' ? 'selected' : ''}>固定费用（按每张票）</option>
        </select>
      </label>
      <label>
        费率值
        <input name="feeValue" type="number" min="0" step="0.01" value="${isEdit ? existing.feeValue : 0}" required />
        <small>比例填小数，如 0.08 表示 8%；固定填单张票手续费金额</small>
      </label>
      <label>
        备注
        <input name="note" placeholder="渠道说明" value="${isEdit ? escapeHtml(existing.note || '') : ''}" />
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

async function deleteChannel(channelId) {
  try {
    await request(`/api/channels/${channelId}`, { method: 'DELETE' });
    await loadDashboard();
  } catch (error) {
    alert(error.message);
  }
}

async function setPerformanceStatus(performanceId, status) {
  await request(`/api/performances/${performanceId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status })
  });
  await loadDashboard();
}

async function handleListClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  const id = button.dataset.id;

  if (action === 'sell') {
    openSellDialog(findPerformance(id));
  }
  if (action === 'checkin') {
    openCheckinDialog(findOrder(id));
  }
  if (action === 'settle') {
    openSettleDialog(findPerformance(id));
  }
  if (action === 'finish') {
    await setPerformanceStatus(id, 'finished');
  }
  if (action === 'cancel') {
    await setPerformanceStatus(id, 'cancelled');
  }
}

async function handleChannelClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  const id = button.dataset.id;

  if (action === 'add-channel') {
    openChannelDialog(null);
  }
  if (action === 'edit-channel') {
    openChannelDialog(findChannel(id));
  }
  if (action === 'delete-channel') {
    if (confirm('确认删除该渠道？已有订单的渠道无法删除。')) {
      await deleteChannel(id);
    }
  }
}

async function handleDialogSubmit(event) {
  event.preventDefault();
  if (!state.pendingAction) return;
  try {
    await state.pendingAction();
    state.pendingAction = null;
    elements.actionDialog.close();
    await loadDashboard();
  } catch (error) {
    elements.dialogTitle.textContent = error.message;
  }
}

elements.refreshBtn.addEventListener('click', loadDashboard);
elements.performanceForm.addEventListener('submit', handlePerformanceSubmit);
elements.statusFilter.addEventListener('change', event => {
  state.statusFilter = event.target.value;
  renderPerformances();
});
elements.performanceList.addEventListener('click', handleListClick);
elements.orderList.addEventListener('click', handleListClick);
elements.channelList.addEventListener('click', handleChannelClick);
document.querySelector('.channel-section')?.addEventListener('click', handleChannelClick);
elements.actionForm.addEventListener('submit', handleDialogSubmit);

loadDashboard().catch(error => {
  elements.performanceList.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
});
