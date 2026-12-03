import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { RouteError } from "./RouteError";
import { installGlobalErrorReporting, resetErrorReporterForTests } from "./errorReporter";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RouteError", () => {
  it("mantiene el reintento y permite salir a Mis viajes sin recargar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();
    const router = createMemoryRouter(
      [
        {
          path: "/",
          loader: () => {
            throw new Error("fallo controlado");
          },
          element: <div />,
          errorElement: <RouteError />,
        },
        {
          path: "/trips",
          element: <div>Mis viajes destino</div>,
        },
      ],
      { initialEntries: ["/"] },
    );

    render(<RouterProvider router={router} />);

    expect(await screen.findByRole("button", { name: "Reintentar →" })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "← Volver a Mis viajes" }));

    expect(await screen.findByText("Mis viajes destino")).toBeInTheDocument();
  });

  it("reporta el error de ruta a /api/client-errors cuando el monitoreo está activo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal("fetch", fetchMock);
    resetErrorReporterForTests();
    const uninstall = installGlobalErrorReporting();
    try {
      const router = createMemoryRouter(
        [
          {
            path: "/",
            loader: () => {
              throw new Error("historia inválida");
            },
            element: <div />,
            errorElement: <RouteError />,
          },
        ],
        { initialEntries: ["/"] },
      );
      render(<RouterProvider router={router} />);
      await screen.findByRole("button", { name: "Reintentar →" });

      const bodies = fetchMock.mock.calls.map((call) =>
        JSON.parse(String((call as unknown as [string, RequestInit])[1].body)),
      );
      expect(bodies).toEqual([expect.objectContaining({ source: "route", message: "historia inválida" })]);
    } finally {
      uninstall();
      vi.unstubAllGlobals();
    }
  });
});
