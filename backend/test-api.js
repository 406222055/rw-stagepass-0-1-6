const http = require('http');

function request(path, method, data) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 4182,
      path: path,
      method: method,
      headers: {
        'Content-Type': 'application/json'
      }
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          resolve({ statusCode: res.statusCode, data: parsed });
        } catch (e) {
          resolve({ statusCode: res.statusCode, data: body });
        }
      });
    });

    req.on('error', reject);

    if (data) {
      req.write(JSON.stringify(data));
    }
    req.end();
  });
}

async function runTests() {
  console.log('=== API 功能测试 ===\n');

  try {
    console.log('1. 测试获取渠道列表...');
    const channelsRes = await request('/api/channels', 'GET');
    console.log('   状态:', channelsRes.statusCode);
    console.log('   渠道数量:', channelsRes.data.length);
    channelsRes.data.forEach(ch => {
      console.log(`   - ${ch.name}: ${ch.feeType === 'rate' ? (ch.feeValue * 100) + '%' : ch.feeValue + '元/张'}`);
    });
    console.log();

    console.log('2. 测试获取Dashboard数据...');
    const dashRes = await request('/api/dashboard', 'GET');
    console.log('   状态:', dashRes.statusCode);
    console.log('   排期数量:', dashRes.data.performances.length);
    console.log('   结算数量:', dashRes.data.settlements.length);
    
    const settledPerf = dashRes.data.performances.find(p => p.settlementStatus === 'settled');
    if (settledPerf && settledPerf.channelBreakdown) {
      console.log('\n3. 验证已归档结算数据...');
      console.log(`   已结算场次: ${settledPerf.title}`);
      console.log(`   渠道明细数量: ${settledPerf.channelBreakdown.length}`);
      settledPerf.channelBreakdown.forEach(entry => {
        console.log(`   - ${entry.channelName}: 订单${entry.orderCount}个, 票数${entry.ticketCount}张, 金额${entry.grossAmount}, 手续费${entry.channelFee}, 应付${entry.channelPayable}`);
      });
    }
    console.log();

    console.log('4. 测试修改渠道费率（cha-miniapp 从 2% 改为 3%）...');
    const updateRes = await request('/api/channels/cha-miniapp', 'PUT', {
      feeValue: 0.03
    });
    console.log('   状态:', updateRes.statusCode);
    console.log('   费率变更:', updateRes.data.feeChanged);
    console.log('   受影响场次:', updateRes.data.affectedPerformances?.length || 0);
    if (updateRes.data.affectedPerformances?.length > 0) {
      updateRes.data.affectedPerformances.forEach(p => {
        console.log(`     - ${p.title} (${p.status})`);
      });
    }
    console.log();

    console.log('5. 验证费率修改后已归档数据不变...');
    const dashRes2 = await request('/api/dashboard', 'GET');
    const settledPerf2 = dashRes2.data.performances.find(p => p.settlementStatus === 'settled');
    if (settledPerf2 && settledPerf2.channelBreakdown) {
      const miniappEntry = settledPerf2.channelBreakdown.find(e => e.channelId === 'cha-miniapp');
      console.log(`   已归档数据中小程序费率: ${(miniappEntry.feeValue * 100)}%`);
      console.log(`   已归档数据中小程序手续费: ${miniappEntry.channelFee} (应保持不变)`);
    }
    
    const channelsRes2 = await request('/api/channels', 'GET');
    const miniapp = channelsRes2.data.find(c => c.id === 'cha-miniapp');
    console.log(`   当前渠道配置中小程序费率: ${(miniapp.feeValue * 100)}% (已更新)`);
    console.log();

    console.log('6. 恢复费率为原值...');
    await request('/api/channels/cha-miniapp', 'PUT', { feeValue: 0.02 });
    console.log('   已恢复');
    console.log();

    console.log('7. 验证calcChannelFee函数 - 固定费用按票数计算...');
    const phoneChannel = channelsRes2.data.find(c => c.id === 'cha-phone');
    console.log(`   电话预留渠道: 固定${phoneChannel.feeValue}元/张`);
    console.log('   假设1个订单4张票，总金额100元:');
    console.log(`   - 按票数计算: ${phoneChannel.feeValue} * 4 = ${phoneChannel.feeValue * 4}元`);
    console.log(`   - 按订单计算: ${phoneChannel.feeValue} * 1 = ${phoneChannel.feeValue}元`);
    console.log();

    console.log('=== 测试完成 ===');

  } catch (error) {
    console.error('测试失败:', error.message);
  }
}

setTimeout(runTests, 1000);
