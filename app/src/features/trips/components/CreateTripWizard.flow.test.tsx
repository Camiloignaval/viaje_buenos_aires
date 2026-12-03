import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { CreateTripWizard } from "./CreateTripWizard";
import type { WizardData, WizardStep } from "./wizard/wizardData";

vi.mock("../api/locationsApi", () => ({
  searchCities: vi.fn(async () => ({ cities: [] })),
  searchAccommodation: vi.fn(async () => ({ places: [] })),
}));
vi.mock("../hooks/useCreateTrip", () => ({
  useCreateTrip: () => ({ mutateAsync: vi.fn(), isError: false, error: null }),
}));

const DESTINATION: Partial<WizardData> = {
  title: "Lisboa",
  country: { code: "PT", name: "Portugal" },
  city: {
    id: "pt-1",
    name: "Lisboa",
    adminName: "Lisboa",
    countryCode: "PT",
    countryName: "Portugal",
    latitude: 38.72,
    longitude: -9.14,
    timezone: "Europe/Lisbon",
  },
  startDateTime: "2026-07-18T09:30",
  endDateTime: "2026-07-24T20:00",
};

function renderWizard(initialStep: WizardStep, initialData: Partial<WizardData> = DESTINATION) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CreateTripWizard onCancel={() => {}} initialStep={initialStep} initialData={initialData} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("CreateTripWizard · flujo de pasos", () => {
  it("'Omitir por ahora' en alojamiento avanza directo al paso siguiente", async () => {
    const user = userEvent.setup();
    renderWizard("accommodation");
    await user.click(screen.getByRole("button", { name: "Omitir por ahora" }));
    expect(screen.getByRole("heading", { name: "¿Quiénes vivirán esta historia contigo?" })).toBeInTheDocument();
  });

  it("'Mi pareja' salta '¿Cuántas personas?' y volver regresa a compañía", async () => {
    const user = userEvent.setup();
    renderWizard("companions");
    await user.click(screen.getByRole("radio", { name: "Mi pareja" }));
    await user.click(screen.getByRole("button", { name: "Continuar →" }));
    expect(screen.queryByRole("heading", { name: "¿Cuántas personas compartirán esta historia?" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "← Volver" }));
    expect(screen.getByRole("heading", { name: "¿Quiénes vivirán esta historia contigo?" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Mi pareja" })).toHaveAttribute("aria-checked", "true");
  });

  it("'Mi familia' mantiene el paso con 3 personas sugeridas y editables", async () => {
    const user = userEvent.setup();
    renderWizard("companions");
    await user.click(screen.getByRole("radio", { name: "Mi familia" }));
    await user.click(screen.getByRole("button", { name: "Continuar →" }));
    const input = screen.getByLabelText("Personas");
    expect(input).toHaveValue(3);

    await user.clear(input);
    await user.type(input, "51");
    expect(screen.getByRole("alert")).toHaveTextContent("Escribe un número entero entre 1 y 50.");
    expect(screen.getByRole("button", { name: "Continuar →" })).toBeDisabled();

    await user.clear(input);
    await user.type(input, "2.5");
    expect(screen.getByRole("button", { name: "Continuar →" })).toBeDisabled();

    await user.clear(input);
    await user.type(input, "4");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar →" })).toBeEnabled();
  });
});
