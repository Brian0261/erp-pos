import { describe, expect, it } from "vitest";
import { HttpErrorResponse } from "@angular/common/http";
import { BoundAuthSessionError } from "../../../core/auth/bound-auth-context";
import {
  classifyAdministrativeCloseFailure,
  classifyAdministrativeCloseSuccess,
  interpretCashStatusRead,
} from "./cash-close-outcome";

const http = (status: number, error?: unknown) => new HttpErrorResponse({ status, error });
const closedAdministratively = { id: 7, status: "CLOSED", closeMode: "ADMINISTRATIVE", closedByUserId: "admin-1", closedAt: "2026-01-01T20:00:00Z" };

describe("COMM-RECOVERY-2 administrative close outcome", () => {
  it("confirms only a 200 that is the requested cash, closed administratively", () => {
    expect(classifyAdministrativeCloseSuccess(closedAdministratively, 7).kind).toBe("CONFIRMED");
    for (const body of [null, "x", 7, [], {}, { ...closedAdministratively, id: 8 }, { ...closedAdministratively, status: "OPEN" },
      { ...closedAdministratively, closeMode: "OWNER" }, { ...closedAdministratively, closeMode: null }, { ...closedAdministratively, id: "7" }]) {
      expect(classifyAdministrativeCloseSuccess(body, 7)).toEqual({ kind: "UNCERTAIN" });
    }
  });

  it("classifies only the audited answers and leaves every other failure uncertain", () => {
    expect(classifyAdministrativeCloseFailure(http(409, { code: "CASH_REGISTER_ALREADY_CLOSED" }))).toEqual({ kind: "ALREADY_CLOSED" });
    expect(classifyAdministrativeCloseFailure(http(409, { code: "CASH_REGISTER_BUSY" }))).toEqual({ kind: "CONTENTION" });
    expect(classifyAdministrativeCloseFailure(http(409, { code: "CASH_REGISTER_OWNER_CLOSE_REQUIRED" }))).toEqual({ kind: "REJECTED", code: "OWNER_CLOSE_REQUIRED" });
    expect(classifyAdministrativeCloseFailure(http(403))).toEqual({ kind: "AUTHORIZATION" });
    expect(classifyAdministrativeCloseFailure(http(401))).toEqual({ kind: "SESSION" });
    expect(classifyAdministrativeCloseFailure(new BoundAuthSessionError())).toEqual({ kind: "SESSION" });
    expect(classifyAdministrativeCloseFailure(http(404))).toEqual({ kind: "REJECTED", code: "NOT_FOUND" });
    expect(classifyAdministrativeCloseFailure(http(422))).toEqual({ kind: "REJECTED", code: "VALIDATION" });
    expect(classifyAdministrativeCloseFailure(http(400))).toEqual({ kind: "REJECTED", code: "VALIDATION" });
    for (const status of [0, 408, 429, 500, 502, 503, 504]) {
      expect(classifyAdministrativeCloseFailure(http(status, { code: "CASH_REGISTER_ALREADY_CLOSED" }))).toEqual({ kind: "UNCERTAIN" });
    }
    for (const body of [null, "<html>", 3, [], {}, { code: 5 }, { code: "OPERATION_BUSY" }, { code: "UNKNOWN" }]) {
      expect(classifyAdministrativeCloseFailure(http(409, body))).toEqual({ kind: "UNCERTAIN" });
    }
    expect(classifyAdministrativeCloseFailure(new Error("x"))).toEqual({ kind: "UNCERTAIN" });
    expect(classifyAdministrativeCloseFailure("text")).toEqual({ kind: "UNCERTAIN" });
  });

  it("reads the recorded state without attributing it to a request and rejects bodies of another cash", () => {
    expect(interpretCashStatusRead({ id: 7, status: "OPEN" }, 7, "admin-1")).toEqual({ kind: "OPEN" });
    expect(interpretCashStatusRead(closedAdministratively, 7, "admin-1")).toEqual({ kind: "CLOSED_ADMINISTRATIVE", byActor: true, closedAt: "2026-01-01T20:00:00Z" });
    expect(interpretCashStatusRead(closedAdministratively, 7, "admin-2")).toEqual({ kind: "CLOSED_ADMINISTRATIVE", byActor: false, closedAt: "2026-01-01T20:00:00Z" });
    expect(interpretCashStatusRead(closedAdministratively, 7, null)).toMatchObject({ byActor: false });
    expect(interpretCashStatusRead({ id: 7, status: "CLOSED", closeMode: "OWNER" }, 7, "admin-1")).toEqual({ kind: "CLOSED_OTHER", closedAt: null });
    expect(interpretCashStatusRead({ id: 7, status: "CLOSED" }, 7, "admin-1")).toEqual({ kind: "CLOSED_OTHER", closedAt: null });
    for (const body of [null, "x", {}, { id: 8, status: "OPEN" }, { id: 7, status: "PENDING" }]) {
      expect(interpretCashStatusRead(body, 7, "admin-1")).toEqual({ kind: "INVALID" });
    }
  });
});
