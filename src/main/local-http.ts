import { request } from "node:http";
import { createServer } from "node:net";

/** Bypass proxy settings and redirects when sending private data to local services. */
export function localJson(
  port: number,
  path: string,
  signal: AbortSignal,
  limit: number,
  upload?: { body: string | Buffer; contentType: string },
): Promise<{ status: number | undefined; value: unknown }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        signal,
        agent: false,
        method: upload ? "POST" : "GET",
        headers: upload && {
          "Content-Type": upload.contentType,
          "Content-Length": Buffer.byteLength(upload.body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) req.destroy(new Error("Local service response is too large."));
          else chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const status = res.statusCode;
            const value: unknown =
              status === 200 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
            resolve({ status, value });
          } catch {
            reject(new Error("Local service did not return valid JSON."));
          }
        });
      },
    );
    req.on("error", reject);
    req.end(upload?.body);
  });
}

export function availableLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const net = createServer();
    net.once("error", reject);
    net.listen(0, "127.0.0.1", () => {
      const address = net.address();
      net.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("Could not allocate a port for Whisper."));
      });
    });
  });
}
