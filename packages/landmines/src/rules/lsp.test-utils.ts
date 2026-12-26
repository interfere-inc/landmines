import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

export async function lintOpenDocument(
  directory: string,
  filename: string,
  content: string,
) {
  const uri = pathToFileURL(join(directory, filename)).href;
  const child = spawn(join(root, "node_modules/.bin/oxlint"), ["--lsp"], {
    cwd: directory,
    timeout: 4000,
  });
  const stderr: string[] = [];

  function send(message: Record<string, unknown>) {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    child.stdin.write(
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
  }

  try {
    return await new Promise<string[]>((resolve, reject) => {
      let buffer = Buffer.alloc(0);
      child.once("error", reject);
      child.once("close", (code) => {
        reject(
          new Error(`Language server closed (${code}): ${stderr.join("")}`),
        );
      });
      child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString()));
      child.stdout.on("data", (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        try {
          while (true) {
            const headerEnd = buffer.indexOf("\r\n\r\n");
            if (headerEnd === -1) {
              return;
            }
            const header = buffer.subarray(0, headerEnd).toString();
            const length = Number(
              /Content-Length: (?<length>\d+)/iu.exec(header)?.groups?.[
                "length"
              ],
            );
            if (!Number.isFinite(length)) {
              throw new TypeError("Missing LSP content length");
            }
            if (buffer.length < headerEnd + 4 + length) {
              return;
            }
            const message = z
              .object({
                id: z.number().optional(),
                method: z.string().optional(),
                params: z.unknown().optional(),
              })
              .parse(
                JSON.parse(
                  buffer
                    .subarray(headerEnd + 4, headerEnd + 4 + length)
                    .toString(),
                ),
              );
            buffer = buffer.subarray(headerEnd + 4 + length);

            if (message.id === 1) {
              send({ method: "initialized", params: {} });
              send({
                method: "textDocument/didOpen",
                params: {
                  textDocument: {
                    uri,
                    languageId: "typescript",
                    version: 1,
                    text: content,
                  },
                },
              });
            }
            if (message.method === "textDocument/publishDiagnostics") {
              const params = z
                .object({
                  uri: z.string(),
                  diagnostics: z.array(z.object({ message: z.string() })),
                })
                .parse(message.params);
              if (params.uri === uri) {
                resolve(
                  params.diagnostics.map((diagnostic) => diagnostic.message),
                );
              }
            }
          }
        } catch (error) {
          reject(
            new Error("Invalid language server response", { cause: error }),
          );
        }
      });
      const workspaceUri = pathToFileURL(directory).href;
      send({
        id: 1,
        method: "initialize",
        params: {
          processId: process.pid,
          rootUri: workspaceUri,
          workspaceFolders: [{ uri: workspaceUri, name: "fixture" }],
          capabilities: {},
        },
      });
    });
  } finally {
    child.kill();
  }
}
