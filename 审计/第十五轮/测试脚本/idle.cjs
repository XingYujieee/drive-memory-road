// node idle.cjs SECS: average system power with nothing of ours running (PowerTelemetryData)
const {execSync} = require('child_process');
const tele = () => { const s = execSync('ioreg -rn AppleSmartBattery').toString(); const g = (k) => +(s.match(new RegExp('"' + k + '"=(\\d+)')) || [0, 0])[1]; return { load: g('AccumulatedSystemLoad'), n: g('SystemLoadAccumulatorCount') }; };
const gpu = () => +(execSync('ioreg -r -d 1 -c IOAccelerator').toString().match(/"Device Utilization %"=(\d+)/) || [0, 0])[1];
const t0 = tele(), u = []; const secs = +(process.argv[2] || 60); let k = 0;
const iv = setInterval(() => { u.push(gpu()); if (++k >= secs) { clearInterval(iv); const t1 = tele(); console.log(JSON.stringify({ secs, systemW: +((t1.load - t0.load) / Math.max(1, t1.n - t0.n) / 1000).toFixed(1), gpuUtil: Math.round(u.reduce((a, b) => a + b, 0) / u.length) })); } }, 1000);
