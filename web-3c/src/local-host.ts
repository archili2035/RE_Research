/**
 * 可访问 Vite 参考资源中间件的浏览器主机名。location.hostname 会用方括号包住 IPv6 地址。
 *
 * Browser hostnames that reach the Vite reference middleware. location.hostname wraps IPv6 in brackets.
 */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export const isLocalHost = (hostname = window.location.hostname) => LOCAL_HOSTS.has(hostname);
