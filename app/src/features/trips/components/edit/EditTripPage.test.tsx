import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Trip } from "../../types";
import EditTripPage from "./EditTripPage";

const { getTrip, updateTrip } = vi.hoisted(() => ({ getTrip: vi.fn(), updateTrip: vi.fn() }));
vi.mock("@/features/trips/api/tripsApi", async (orig) => ({
  ...(await orig<typeof import("@/features/trips/api/tripsApi")>()),
  getTrip,
  updateTrip,
}));

afterEach(() => {
  vi.clearAllMocks();
});

function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: "trip-1",
    title: "Buenos Aires en familia",
    destination: {
      countryCode: "AR",
      countryName: "Argentina",
      cityId: "nomi-111",
      cityName: "Buenos Aires",
      latitude: -34.6,
      longitude: -58.38,
      timezone: "America/Argentina/Buenos_Aires",
    },
    baseStoryId: "ba-2026",
    storyStatus: "ready",
    status: "active",
    role: "owner",
    updatedAt: "2026-07-01T12:00:00.000Z",
    startDateTime: "2026-07-18T09:30",
    endDateTime: "2026-07-21T22:00",
    travelCompanions: "family",
    expectedTravelers: 4,
    travelPace: "slow",
    members: [
      { userId: "u1", role: "owner", joinedAt: "2026-07-01T12:00:00.000Z" },
      { userId: "u2", role: "editor", joinedAt: "2026-07-01T12:00:00.000Z" },
      { userId: "u3", role: "editor", joinedAt: "2026-07-01T12:00:00.000Z" },
    ],
    ...overrides,
  };
}

function renderEdit() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/trips/trip-1/editar"]}>
        <Routes>
          <Route path="trips/:tripId/editar" element={<EditTripPage />} />
          <Route path="trips/:tripId" element={<div>Portada del viaje</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("EditTripPage", () => {
  it("muestra el resumen editable con los datos del viaje y el destino fijo", async () => {
    getTrip.mockResolvedValue({ trip: trip() });
    renderEdit();

    expect(await screen.findByRole("heading", { name: "¿Qué quieren cambiar?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cambiar título, actualmente Buenos Aires en familia/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cambiar cantidad de personas, actualmente 4 personas/ })).toBeInTheDocument();
    expect(screen.getByText(/El destino no cambia: otro destino es otro viaje/)).toBeInTheDocument();
    // Sin cambios todavía: no hay nada que guardar.
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();
  });

  it("edita el título reutilizando el paso del wizard y guarda solo lo que cambió", async () => {
    getTrip.mockResolvedValue({ trip: trip() });
    updateTrip.mockResolvedValue({ trip: trip({ title: "Buenos Aires con abuela" }) });
    const user = userEvent.setup();
    renderEdit();

    await user.click(await screen.findByRole("button", { name: /Cambiar título/ }));
    const input = screen.getByLabelText("Título");
    await user.clear(input);
    await user.type(input, "Buenos Aires con abuela");
    await user.click(screen.getByRole("button", { name: "Continuar →" }));

    expect(screen.getByRole("button", { name: /Cambiar título, actualmente Buenos Aires con abuela/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(updateTrip).toHaveBeenCalledWith("trip-1", { title: "Buenos Aires con abuela" });
    expect(await screen.findByText("Portada del viaje")).toBeInTheDocument();
  });

  it("no permite menos personas que quienes ya están en el viaje", async () => {
    getTrip.mockResolvedValue({ trip: trip() });
    const user = userEvent.setup();
    renderEdit();

    await user.click(await screen.findByRole("button", { name: /Cambiar cantidad de personas/ }));
    const input = screen.getByLabelText("Personas");
    await user.clear(input);
    await user.type(input, "2");
    await user.click(screen.getByRole("button", { name: "Continuar →" }));
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Ya son 3 en este viaje");
    expect(updateTrip).not.toHaveBeenCalled();
  });

  it("'Omitir por ahora' quita un opcional y lo envía vacío al guardar", async () => {
    getTrip.mockResolvedValue({ trip: trip() });
    updateTrip.mockResolvedValue({ trip: trip({ travelPace: undefined }) });
    const user = userEvent.setup();
    renderEdit();

    await user.click(await screen.findByRole("button", { name: /Cambiar ritmo/ }));
    await user.click(screen.getByRole("button", { name: "Omitir por ahora" }));
    expect(screen.getByRole("button", { name: /Cambiar ritmo, actualmente Sin ritmo elegido/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(updateTrip).toHaveBeenCalledWith("trip-1", { travelPace: null });
  });

  it("muestra con calma el error del servidor y no sale de la edición", async () => {
    getTrip.mockResolvedValue({ trip: trip() });
    updateTrip.mockRejectedValue(new Error("La fecha especial quedó fuera de las nuevas fechas."));
    const user = userEvent.setup();
    renderEdit();

    await user.click(await screen.findByRole("button", { name: /Cambiar ritmo/ }));
    await user.click(screen.getByRole("button", { name: "Omitir por ahora" }));
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("La fecha especial quedó fuera de las nuevas fechas.");
    expect(screen.queryByText("Portada del viaje")).not.toBeInTheDocument();
  });

  it("pareja/solo no muestran el paso de cantidad; solo no muestra nombres", async () => {
    getTrip.mockResolvedValue({ trip: trip({ travelCompanions: "solo", expectedTravelers: 1, members: undefined }) });
    renderEdit();
    await screen.findByRole("heading", { name: "¿Qué quieren cambiar?" });
    expect(screen.queryByRole("button", { name: /Cambiar cantidad de personas/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cambiar nombres/ })).not.toBeInTheDocument();
  });

  it("quien no es owner vuelve a la Portada", async () => {
    getTrip.mockResolvedValue({ trip: trip({ role: "editor" }) });
    renderEdit();
    expect(await screen.findByText("Portada del viaje")).toBeInTheDocument();
    expect(updateTrip).not.toHaveBeenCalled();
  });
});
