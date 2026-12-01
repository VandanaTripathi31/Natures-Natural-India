// Regression test: the error handler used to crash with
// "TypeError: Right-hand side of 'instanceof' is not an object" for EVERY error
// (e.g. a CORS rejection), hiding the real message behind a second error.
import test from "node:test";
import assert from "node:assert/strict";
import { errorHandler } from "../src/middleware/errorMiddleware.js";

function res() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => ((r.statusCode = c), r);
  r.json = (b) => ((r.body = b), r);
  return r;
}

test("generic errors (e.g. CORS rejection) return their message instead of crashing", () => {
  const r = res();
  errorHandler(new Error("Not allowed by CORS"), {}, r, () => {});
  assert.equal(r.statusCode, 500);
  assert.equal(r.body.message, "Not allowed by CORS");
});

test("upload errors return 400", () => {
  const r = res();
  const err = new Error("Only image files are allowed");
  errorHandler(err, {}, r, () => {});
  assert.equal(r.statusCode, 400);
  const m = Object.assign(new Error("File too large"), { name: "MulterError" });
  const r2 = res();
  errorHandler(m, {}, r2, () => {});
  assert.equal(r2.statusCode, 400);
});

test("duplicate-key and bad-id errors keep their status codes", () => {
  let r = res();
  errorHandler({ code: 11000, keyPattern: { slug: 1 } }, {}, r, () => {});
  assert.equal(r.statusCode, 409);
  r = res();
  errorHandler({ name: "CastError" }, {}, r, () => {});
  assert.equal(r.statusCode, 400);
});
