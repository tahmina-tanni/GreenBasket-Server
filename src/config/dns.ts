import dns from "node:dns";
import { env } from "./env";

export const configureDNS = (): void => {
  const raw = env.DNS_SERVERS?.trim();

  if (!raw) {
    return;
  }

  const servers = raw
    .split(",")
    .map((server) => server.trim())
    .filter(Boolean);

  if (servers.length === 0) {
    return;
  }

  dns.setServers(servers);
  console.log(`DNS servers configured (count=${servers.length}).`);
};
