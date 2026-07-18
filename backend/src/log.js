// Tiny logger: log('pico', 'connected') -> "12:34:56 [pico] connected"
export function log(tag, ...args) {
  const time = new Date().toLocaleTimeString('en-US', { hour12: false });
  console.log(`${time} [${tag}]`, ...args);
}
