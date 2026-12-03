import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installGlobalErrorReporting,
  reportClientError,
  resetErrorReporterForTests,
} from "./errorReporter";

const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
let uninstall: () => void = () => undefined;

beforeEach(() => {
  resetErrorReporterForTests();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  uninstall();
  uninstall = () => undefined;
  vi.unstubAllGlobals();
});

function sentBodies() {
  return fetchMock.mock.calls.map((call) => {
    const init = (call as unknown as [string, RequestInit])[1];
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  });
}

describe("errorReporter", () => {
  it("no envía nada si no fue activado (desarrollo/tests)", () => {
    expect(reportClientError(new Error("boom"), "route")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("envía ruta sin query, mensaje y stack a /api/client-errors", () => {
    uninstall = installGlobalErrorReporting();
    window.history.pushState({}, "", "/trips/abc?email=kari@example.com#x");
    reportClientError(new TypeError("boom"), "route");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/client-errors");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    const body = sentBodies()[0];
    expect(body).toMatchObject({ source: "route", name: "TypeError", message: "boom", path: "/trips/abc" });
    expect(JSON.stringify(body)).not.toContain("kari@example.com");
  });

  it("deduplica por mensaje y corta en 5 reportes por página", () => {
    uninstall = installGlobalErrorReporting();
    reportClientError(new Error("igual"), "window");
    reportClientError(new Error("igual"), "window");
    for (let i = 0; i < 10; i += 1) reportClientError(new Error(`distinto ${i}`), "window");
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("engancha window error y unhandledrejection", () => {
    uninstall = installGlobalErrorReporting();
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("global"), message: "global" }));
    const rejection = new Event("unhandledrejection") as PromiseRejectionEvent;
    Object.defineProperty(rejection, "reason", { value: "promesa rota" });
    window.dispatchEvent(rejection);
    // Error de carga de recurso: sin error ni mensaje, se ignora.
    window.dispatchEvent(new ErrorEvent("error"));

    expect(sentBodies().map((body) => [body.source, body.message])).toEqual([
      ["window", "global"],
      ["unhandledrejection", "promesa rota"],
    ]);
  });

  it("describe un ErrorResponse de react-router por su status", () => {
    uninstall = installGlobalErrorReporting();
    reportClientError({ status: 404, statusText: "Not Found", data: null }, "route");
    expect(sentBodies()[0]).toMatchObject({ name: "RouteErrorResponse", message: "404 Not Found" });
  });
});
