import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";

const reserved = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  reserved.addSubnet(prefix, bits, "ipv4");

export function isDistributionPublicAddress(address: string) {
  return isIP(address) === 4 && !reserved.check(address, "ipv4");
}

export class DistributionNetworkError extends Error {
  constructor(
    readonly code:
      | "url"
      | "address"
      | "redirect"
      | "format"
      | "size"
      | "status"
      | "transport",
    readonly httpStatus?: number
  ) {
    super(code);
  }
}

function stopOnAbort<T>(pending: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    void pending
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", stop));
  });
}

export async function readDistributionSource(
  raw: string,
  hosts: readonly string[],
  signal: AbortSignal,
  {
    kind,
    maxBytes,
    method = "GET",
    headers = {},
    body,
  }: {
    kind: "html" | "json";
    maxBytes: number;
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
  }
) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    !hosts.includes(url.hostname)
  )
    throw new DistributionNetworkError("url");

  const addresses = await stopOnAbort(
    lookup(url.hostname, { family: 4, all: true }),
    signal
  );
  if (
    !addresses.length ||
    addresses.some(({ address }) => !isDistributionPublicAddress(address))
  )
    throw new DistributionNetworkError("address");
  const { address } = addresses[0];
  signal.throwIfAborted();

  // Pin the validated address when connecting; the hostname remains the TLS identity.
  return new Promise<string>((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        family: 4,
        agent: false,
        signal,
        method,
        headers: {
          Accept: kind === "html" ? "text/html" : "application/json",
          "Accept-Encoding": "identity",
          "Cache-Control": "no-cache",
          "User-Agent": "Canon-Public-Source-Check/1.3",
          ...headers,
        },
        lookup: (_name, _options, callback) => callback(null, address, 4),
      },
      (response) => {
        const fail = (error: DistributionNetworkError) => {
          reject(error);
          response.destroy();
        };
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400)
          return fail(new DistributionNetworkError("redirect", status));
        if (status < 200 || status >= 300)
          return fail(new DistributionNetworkError("status", status));
        const contentType = response.headers["content-type"]
          ?.split(";", 1)[0]
          .trim()
          .toLowerCase();
        const encoding = response.headers["content-encoding"];
        if (
          (encoding && encoding !== "identity") ||
          contentType !== (kind === "html" ? "text/html" : "application/json")
        )
          return fail(new DistributionNetworkError("format"));
        if (Number(response.headers["content-length"]) > maxBytes)
          return fail(new DistributionNetworkError("size"));
        let total = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes)
            return fail(new DistributionNetworkError("size"));
          chunks.push(chunk);
        });
        response.once("end", () =>
          resolve(Buffer.concat(chunks).toString("utf8"))
        );
        response.once("error", () =>
          reject(new DistributionNetworkError("transport"))
        );
      }
    );
    req.once("socket", (socket) => {
      socket.once("secureConnect", () => {
        if (socket.remoteAddress !== address)
          req.destroy(new DistributionNetworkError("address"));
      });
    });
    req.once("error", (error) =>
      reject(
        error instanceof DistributionNetworkError
          ? error
          : new DistributionNetworkError("transport")
      )
    );
    req.end(body);
  });
}
