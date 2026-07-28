// 公网隧道脚本 - 让外网可以访问兼职管家
const localtunnel = require('localtunnel');

(async () => {
  const tunnel = await localtunnel({ port: 3000 });
  console.log('\n========================================');
  console.log('  公网访问地址（发给兼职人员）:');
  console.log('  ' + tunnel.url);
  console.log('========================================\n');
  
  tunnel.on('close', () => {
    console.log('隧道已关闭');
  });
  
  tunnel.on('error', (err) => {
    console.log('隧道错误:', err.message);
  });
})();
