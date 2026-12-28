// お試し版と見本シートに入れる、架空の従業員・休みの連絡・勤怠。偽物の Google の上で本物の操作として入力する
function seed(gas, app) {
  const names = ['見本 花子', '見本 太郎', '見本 一郎', '見本 よし子', '見本 さくら', '見本 健', '見本 まさる', '見本 ゆき'];
  // [従業員, 今日から何日後, ボタン]
  const plans = [[0, 1, 0], [0, 3, 3], [1, 1, 1], [2, 8, 0], [3, 8, 0], [4, 8, 2], [5, 8, 3], [6, 8, 0], [7, 8, 1], [1, 10, 0], [2, 11, 3], [0, 14, 0],
    [3, 14, 0], [4, 16, 0], [5, 17, 1], [6, 21, 0], [7, 21, 0], [1, 21, 3], [2, 22, 2], [0, 24, 3], [5, 28, 0], [4, 28, 0], [3, 31, 0]];
  const pin = gas.demoPin, real = gas.ctl.now;
  const token = app.api('login', '', { pin }).data.token, key = gas.store.TABLET_KEY;
  names.forEach(name => app.api('saveEmployee', token, { name }));
  const b = app.api('boot', key).data, t0 = new Date(b.today + 'T00:00:00+09:00').getTime();
  const day = n => new Date(t0 + n * 864e5 + 9 * 3600e3).toISOString().slice(0, 10);
  plans.forEach(x => app.api('submit', key, { emp: b.employees[x[0]].id, date: day(x[1]), type: b.types[x[2]].id, start: '8:00', end: '12:00' }));
  for (let d = -5; d < 0; d++) {
    if (new Date(t0 + d * 864e5 + 9 * 3600e3).getUTCDay() === 0) continue;
    [0, 1, 2, 3, 4, 5].filter(i => (i + d + 9) % 4).forEach(i => {
      const at = (min, kind, h) => { gas.ctl.now = () => new Date(t0 + d * 864e5 + min * 60000); app.api('punch', key, { emp: b.employees[i].id, kind, health: b.healths[h].id }); };
      const tired = (i * 3 - d) % 5 === 1 ? 1 : 0;
      at(475 + i * 2, '出勤', i === 3 && d === -2 ? 3 : 0); at(720, '休憩入り', tired); at(780, '休憩おわり', tired);
      if (!(i === 2 && d === -1)) at(1020 + (i * 7 - d) % 25, '退勤', tired ? 2 : 0); // 1 人だけ押し忘れの例
    });
  }
  gas.ctl.now = real;
}
if (typeof module !== 'undefined') module.exports = { seed };
