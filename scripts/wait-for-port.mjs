/**
 * Wait for a TCP port to become available.
 * Usage: node scripts/wait-for-port.js <port> <timeout_seconds> [label]
 */
import net from 'net';

const [port, timeout, label] = [process.argv[2], process.argv[3], process.argv[4] || `port ${process.argv[2]}`];
if (!port) { console.error('Usage: wait-for-port.js <port> <timeout> [label]'); process.exit(1); }

const deadline = Date.now() + (Number(timeout) || 30) * 1000;

function check() {
  if (Date.now() > deadline) {
    console.error(`❌ Timed out waiting for ${label} on port ${port}`);
    process.exit(1);
  }
  const socket = net.createConnection(Number(port), '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); console.log(`✅ ${label} ready on port ${port}`); process.exit(0); });
  socket.on('error', () => { socket.destroy(); setTimeout(check, 500); });
}

check();
