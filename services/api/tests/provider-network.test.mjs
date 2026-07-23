import assert from "node:assert/strict";
import test from "node:test";

import { fetchWithTransientRetry, networkErrorCode } from "../src/providers/utils.mjs";

function networkFailure(code, message = "socket disconnected") {
  const cause = Object.assign(new Error(message), { code });
  return new TypeError("fetch failed", { cause });
}

test("safe GET requests retry transient proxy and TLS failures", async () => {
  let calls = 0;
  const delays = [];
  const response = await fetchWithTransientRetry("https://gmail.googleapis.com/profile", {}, {
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) throw networkFailure("ECONNRESET");
      return new Response("{}", { status: 200 });
    },
    delayImpl: async (milliseconds) => delays.push(milliseconds),
  });

  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [250, 500]);
});

test("POST retries only when TLS was not established and the request was not sent", async () => {
  let calls = 0;
  const response = await fetchWithTransientRetry("https://oauth2.googleapis.com/token", {
    method: "POST",
  }, {
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        throw networkFailure(
          "ECONNRESET",
          "Client network socket disconnected before secure TLS connection was established",
        );
      }
      return new Response("{}", { status: 200 });
    },
    delayImpl: async () => {},
  });

  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test("ambiguous POST failures are not retried to avoid duplicate mutations", async () => {
  let calls = 0;
  await assert.rejects(
    fetchWithTransientRetry("https://example.com/action", { method: "POST" }, {
      fetchImpl: async () => {
        calls += 1;
        throw networkFailure("ECONNRESET", "other side closed");
      },
      delayImpl: async () => {},
    }),
    /fetch failed/,
  );

  assert.equal(calls, 1);
  assert.equal(networkErrorCode(networkFailure("ECONNRESET")), "ECONNRESET");
});

test("provider requests time out instead of blocking the automatic sync worker", async () => {
  await assert.rejects(
    fetchWithTransientRetry("https://example.com/hangs", {}, {
      retries: 0,
      requestTimeoutMs: 10,
      fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      }),
    }),
    (error) => error.name === "TimeoutError" && networkErrorCode(error) === "ETIMEDOUT",
  );
});
