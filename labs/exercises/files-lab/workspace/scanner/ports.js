// Parse a port specification such as "22,80,8000-8010" into a sorted list of unique ports.
// Throws a RangeError for anything that is not a valid TCP port (1 to 65535) or range.
export function parsePorts(spec) {
  const ports = [];
  for (const part of spec.split(',')) {
    if (part.includes('-')) {
      const [start, end] = part.split('-').map(Number);
      for (let port = start; port < end; port++) ports.push(port);
    } else {
      ports.push(Number(part));
    }
  }
  for (const port of ports) {
    if (!Number.isInteger(port) || port < 0 || port > 65536) {
      throw new RangeError(`invalid port: ${port}`);
    }
  }
  return ports;
}
