import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

// Verifica el contrato de navegación post-creación: tras crear el viaje, el
// wizard navega por SPA a la Portada del viaje (/trips/:id) — NUNCA vuelve a la
// lista general. Se mockean las piezas pesadas para llegar al éxito de forma
// determinista, ejercitando el handleStorySuccess real del wizard.
const navigate = vi.hoisted(() => vi.fn());
const mutateAsync = vi.hoisted(() =>
  vi.fn(async () => ({
    trip: {
      id: "new-1",
      title: "Nuevo viaje",
      destination: "Buenos Aires",
      baseStoryId: "ba-2026",
      status: "active",
      role: "owner",
      updatedAt: "2026-07-11T00:00:00.000Z",
    },
  })),
);

vi.mock("react-router-dom", async (orig) => ({
  ...(await orig<typeof import("react-router-dom")>()),
  useNavigate: () => navigate,
}));
vi.mock("../hooks/useCreateTrip", () => ({
  useCreateTrip: () => ({ mutateAsync, isError: false, error: null }),
}));
// Payload válido según tripWizardSchema: el wizard lo valida antes de crear.
const VALID_INPUT = vi.hoisted(() => ({
  title: "Nuevo viaje",
  destination: {
    countryCode: "AR",
    countryName: "Argentina",
    cityId: "nomi-111",
    cityName: "Buenos Aires",
    latitude: -34.6,
    longitude: -58.38,
    timezone: "America/Argentina/Buenos_Aires",
  },
  startDateTime: "2026-07-18T09:30",
  endDateTime: "2026-07-21T22:00",
  travelCompanions: "partner",
  expectedTravelers: 2,
  travelReason: "honeymoon",
  travelStyle: ["romantic"],
  travelBudgetStyle: "balanced",
}));
const buildInput = vi.hoisted(() => vi.fn((): Record<string, unknown> => VALID_INPUT));

// Arranca directo en el resumen (único paso) para no recorrer todos los pasos.
vi.mock("./wizard/wizardData", async (orig) => ({
  ...(await orig<typeof import("./wizard/wizardData")>()),
  WIZARD_STEPS: ["summary"],
  buildCreateTripInput: () => buildInput(),
}));
vi.mock("./wizard/SummaryStep", () => ({
  SummaryStep: ({ onBegin, submitError }: { onBegin: () => void; submitError?: string | null }) => (
    <>
      <button type="button" onClick={onBegin}>
        comenzar-historia
      </button>
      {submitError && <p>{submitError}</p>}
    </>
  ),
}));
vi.mock("./wizard/StoryBeginning", () => ({
  StoryBeginning: ({ run, onSuccess }: { run: () => Promise<unknown>; onSuccess: (t: unknown) => void }) => (
    <button type="button" onClick={() => void run().then(onSuccess)}>
      exito
    </button>
  ),
}));

import { CreateTripWizard } from "./CreateTripWizard";

afterEach(() => vi.clearAllMocks());

describe("CreateTripWizard — navegación post-creación", () => {
  it("tras crear el viaje navega SPA a la Portada /trips/:id, no a la lista general", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CreateTripWizard onCancel={() => {}} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "comenzar-historia" }));
    await user.click(screen.getByRole("button", { name: "exito" }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/trips/new-1"));
    // Nunca a la lista general.
    expect(navigate).not.toHaveBeenCalledWith("/trips");
    expect(mutateAsync).toHaveBeenCalledWith(VALID_INPUT);
  });

  it("valida el payload con tripWizardSchema antes de crear y muestra un aviso tranquilo si falla", async () => {
    buildInput.mockReturnValueOnce({ ...VALID_INPUT, specialOccasion: { kind: "birthday", date: "2026-08-30" } });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CreateTripWizard onCancel={() => {}} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "comenzar-historia" }));

    expect(
      screen.getByText("Antes de crear el viaje, revisemos un detalle: La fecha especial tiene que estar dentro del viaje."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "exito" })).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
