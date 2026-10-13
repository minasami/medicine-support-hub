// CONNECT proxy emulating a mobile link: shared downlink/uplink bandwidth + fixed RTT. Usage: node throttle-proxy.mjs port downKbps upKbps rttMs
import net from 'node:net'; import http from 'node:http';
const [port, down, up, rtt] = process.argv.slice(2).map(Number);
const pipe = (bps) => { let free = Date.now(); // shared token bucket (serializes bytes on the link)
  return (src, dst) => src.on('data', (chunk) => { src.pause(); const now = Date.now(); free = Math.max(free, now) + (chunk.length * 8 * 1000) / bps;
    setTimeout(() => { dst.write(chunk); src.resume(); }, free - now + rtt / 2); }); };
const dl = pipe(down * 1000), ul = pipe(up * 1000);
const srv = http.createServer(); srv.on('connect', (req, cs, head) => { const [h, p] = req.url.split(':');
  const ss = net.connect(+p || 443, h, () => { setTimeout(() => { cs.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) ss.write(head); ul(cs, ss); dl(ss, cs); }, rtt); });
  ss.on('error', () => cs.destroy()); cs.on('error', () => ss.destroy()); ss.on('close', () => cs.end()); cs.on('close', () => ss.end()); });
srv.listen(port);
