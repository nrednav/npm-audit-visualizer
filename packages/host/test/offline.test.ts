import dns from "node:dns";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  LIFECYCLE_SCHEMA_VERSION,
  type Lifecycle,
} from "@npm-audit-visualizer/contract";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { digestOf } from "../src/report/identity.js";
import { artifactOf, recordOf, unknown } from "./exception-fixtures.js";
import { createTemporaryAssets, type TemporaryAssets } from "./support.js";

let assets: TemporaryAssets;
let workspace: string;

const fixturePath = (name: string): string =>
  new URL(`../../contract/test/fixtures/${name}.json`, import.meta.url)
    .pathname;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

beforeEach(async () => {
  assets = await createTemporaryAssets();
  workspace = await mkdtemp(path.join(tmpdir(), "nav-offline-"));
});

afterEach(async () => {
  await assets.dispose();
  await rm(workspace, { recursive: true, force: true });
});

type Guard = {
  outbound: string[];
  restore: () => void;
};

/**
 * Watches the process for any outbound activity while the CLI prepares its
 * payload. DNS, TCP connects, HTTP and HTTPS client requests, and global fetch
 * are all covered, so a new lifecycle lookup cannot slip past the default path.
 * The product's own loopback listener is a server bind, not a connect, and is
 * not counted.
 */
const installGuard = (): Guard => {
  const outbound: string[] = [];
  const originalLookup = dns.lookup;
  const originalPromisesLookup = dns.promises.lookup;
  const originalConnect = net.Socket.prototype.connect;
  const originalHttpRequest = http.request;
  const originalHttpsRequest = https.request;
  const originalFetch = globalThis.fetch;

  const recordHost = (host: unknown): void => {
    if (typeof host === "string" && !LOOPBACK_HOSTS.has(host)) {
      outbound.push(`dns:${host}`);
    }
  };

  dns.lookup = ((hostname: string, ...rest: unknown[]) => {
    recordHost(hostname);
    return (originalLookup as (...args: unknown[]) => unknown)(
      hostname,
      ...rest,
    );
  }) as typeof dns.lookup;

  dns.promises.lookup = ((hostname: string, ...rest: unknown[]) => {
    recordHost(hostname);
    return (originalPromisesLookup as (...args: unknown[]) => unknown)(
      hostname,
      ...rest,
    );
  }) as typeof dns.promises.lookup;

  net.Socket.prototype.connect = function patchedConnect(
    this: net.Socket,
    ...args: unknown[]
  ) {
    const first = args[0];
    const host =
      first !== null && typeof first === "object"
        ? (first as { host?: unknown }).host
        : typeof args[1] === "string"
          ? args[1]
          : undefined;

    if (typeof host === "string" && !LOOPBACK_HOSTS.has(host)) {
      outbound.push(`connect:${host}`);
    } else if (typeof first === "number" && typeof args[1] !== "string") {
      // A localhost numeric port with no host means 127.0.0.1.
    }

    return (originalConnect as (...a: unknown[]) => net.Socket).apply(
      this,
      args,
    );
  } as typeof net.Socket.prototype.connect;

  http.request = ((...args: unknown[]) => {
    outbound.push("http.request");
    return (originalHttpRequest as (...a: unknown[]) => unknown)(...args);
  }) as typeof http.request;

  https.request = ((...args: unknown[]) => {
    outbound.push("https.request");
    return (originalHttpsRequest as (...a: unknown[]) => unknown)(...args);
  }) as typeof https.request;

  globalThis.fetch = ((...args: unknown[]) => {
    outbound.push("fetch");
    return (originalFetch as (...a: unknown[]) => unknown)(...args);
  }) as typeof fetch;

  return {
    outbound,
    restore: () => {
      dns.lookup = originalLookup;
      dns.promises.lookup = originalPromisesLookup;
      net.Socket.prototype.connect = originalConnect;
      http.request = originalHttpRequest;
      https.request = originalHttpsRequest;
      globalThis.fetch = originalFetch;
    },
  };
};

describe("the file-based default path stays offline", () => {
  it("opens no outbound connection or request while reading lifecycle evidence", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const reportBytes = await readFile(reportPath);
    const digest = digestOf(new Uint8Array(reportBytes));

    const lifecycle: Lifecycle = {
      schemaVersion: LIFECYCLE_SCHEMA_VERSION,
      reportDigest: digest,
      producer: { name: "offline-test", version: "1.0.0" },
      observedAt: "2026-12-01T00:00:00Z",
      packagesExamined: ["left-pad"],
      records: [
        {
          name: "left-pad",
          range: ">=1.0.0 <2.0.0",
          state: "deprecated",
          message: "Use padStart instead.",
          source: "https://registry.npmjs.org/left-pad",
        },
      ],
    };
    const lifecyclePath = path.join(workspace, "lifecycle.json");
    await writeFile(lifecyclePath, JSON.stringify(lifecycle), "utf8");

    const exceptionPath = path.join(workspace, "exceptions.json");
    await writeFile(
      exceptionPath,
      JSON.stringify(
        artifactOf({
          subject: { kind: "report", digest },
          records: [
            recordOf({
              advisoryIds: ["GHSA-c2qf-rxjj-qqgw"],
              package: {
                name: "semver",
                range: unknown("the test states no range"),
                paths: unknown("the test states no path"),
              },
              expiresAt: "2027-04-01T00:00:00Z",
              reviewDate: "2027-03-01T00:00:00Z",
            }),
          ],
        }),
      ),
      "utf8",
    );

    const guard = installGuard();
    const out: string[] = [];
    const err: string[] = [];
    const controller = new AbortController();
    let address = "";

    const running = run(
      [
        "--file",
        reportPath,
        "--lifecycle",
        lifecyclePath,
        "--exceptions",
        exceptionPath,
        "--no-open",
        "--port",
        "0",
      ],
      {
        cwd: workspace,
        assetsDir: assets.directory,
        auditProject: async () => {
          throw new Error("the automatic audit was not expected to run");
        },
        now: () => new Date("2026-12-01T00:00:00Z"),
        out: (line) => {
          out.push(line);
          const match = line.match(/http:\/\/[^ ]+/);
          if (match !== null) {
            address = match[0];
            controller.abort();
          }
        },
        err: (line) => {
          err.push(line);
        },
        openSurface: () => undefined,
        signal: controller.signal,
      },
    );

    const code = await running;
    guard.restore();

    expect(code).toBe(0);
    expect(address).not.toBe("");
    expect(err).toEqual([]);
    expect(guard.outbound).toEqual([]);
  });

  it("opens no outbound connection while reading an adapter exception file", async () => {
    const reportPath = fixturePath("few-vulnerabilities-audit-report");
    const exceptionPath = path.join(workspace, ".nsprc");
    await writeFile(
      exceptionPath,
      [
        "GHSA-c2qf-rxjj-qqgw:",
        "  notes: Accepted while the build tool is replaced.",
        "  expiry: 2027-04-01",
      ].join("\n"),
      "utf8",
    );

    const guard = installGuard();
    const out: string[] = [];
    const err: string[] = [];
    const controller = new AbortController();

    const running = run(
      [
        "--file",
        reportPath,
        "--exceptions",
        exceptionPath,
        "--no-open",
        "--port",
        "0",
      ],
      {
        cwd: workspace,
        assetsDir: assets.directory,
        auditProject: async () => {
          throw new Error("the automatic audit was not expected to run");
        },
        now: () => new Date("2026-12-01T00:00:00Z"),
        out: (line) => {
          out.push(line);
          if (line.includes("http://localhost")) {
            controller.abort();
          }
        },
        err: (line) => {
          err.push(line);
        },
        openSurface: () => undefined,
        signal: controller.signal,
      },
    );

    const code = await running;
    guard.restore();

    expect(code).toBe(0);
    expect(out.some((line) => line.includes("http://localhost"))).toBe(true);
    expect(err).toEqual([]);
    expect(guard.outbound).toEqual([]);
  });

  it("depends on no registry client and makes no outbound call in host source", async () => {
    const manifest = JSON.parse(
      await readFile(
        new URL("../package.json", import.meta.url).pathname,
        "utf8",
      ),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };

    // The published package carries no runtime dependency: everything it needs
    // is bundled into the standalone executable at build time.
    expect(manifest.dependencies ?? {}).toEqual({});
    expect(manifest.optionalDependencies ?? {}).toEqual({});
    expect(manifest.peerDependencies ?? {}).toEqual({});
    expect(manifest.devDependencies?.semver).toBeTypeOf("string");
    expect(manifest.devDependencies?.["jsonc-parser"]).toBeTypeOf("string");
    expect(manifest.devDependencies?.yaml).toBeTypeOf("string");

    const declared = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    });

    expect(
      declared.filter((name) =>
        /npm-registry-fetch|make-fetch-happen|pacote|registry-client/.test(
          name,
        ),
      ),
    ).toEqual([]);

    const sources = await readdir(new URL("../src", import.meta.url).pathname, {
      recursive: true,
      withFileTypes: true,
    });
    const offenders: string[] = [];

    for (const entry of sources) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const text = await readFile(
        path.join(entry.parentPath, entry.name),
        "utf8",
      );
      if (
        /(^|[^a-zA-Z])fetch\(|https?\.request\(|from "node:https"/.test(text)
      ) {
        offenders.push(entry.name);
      }
    }

    expect(offenders).toEqual([]);
  });
});
