import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PersonalPage from "./PersonalPage";

const { listTrips, logoutMutate } = vi.hoisted(() => ({
  listTrips: vi.fn(),
  logoutMutate: vi.fn(),
}));

vi.mock("@/features/trips/api/tripsApi", async (orig) => ({
  ...(await orig<typeof import("@/features/trips/api/tripsApi")>()),
  listTrips,
}));

vi.mock("@/features/auth/hooks/useSession", () => ({
  useSession: () => ({ user: { email: "kari@alaia.test" } }),
}));

vi.mock("@/features/auth/hooks/useLogout", () => ({
  useLogout: () => ({ mutate: logoutMutate }),
}));

vi.mock("@/features/pwa/PwaInstallPrompt", () => ({
  PwaInstallPrompt: () => <section aria-label="Instalar Alaia">Instalar Alaia</section>,
}));

vi.mock("@/features/pwa/PushCompanion", () => ({
  PushCompanion: ({ eligible }: { eligible: boolean }) => (
    <section aria-label="Acompañamiento" data-eligible={String(eligible)}>Acompañamiento</section>
  ),
}));

vi.mock("@/features/feedback/components/FeedbackSection", () => ({
  FeedbackSection: () => <section aria-label="Sugerencias">Sugerencias</section>,
}));

function renderPersonalPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/para-ustedes"]}>
        <PersonalPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("PersonalPage", () => {
  it("reúne los gestos personales fuera de la biblioteca", async () => {
    listTrips.mockResolvedValue({ trips: [] });

    renderPersonalPage();

    expect(await screen.findByRole("heading", { name: "Para ustedes" })).toBeInTheDocument();
    expect(screen.getByText(/Toda historia empieza/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Acompañamiento")).toBeInTheDocument();
    expect(screen.getByLabelText("Instalar Alaia")).toBeInTheDocument();
    expect(screen.getByLabelText("Sugerencias")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cuenta" })).toBeInTheDocument();
    expect(screen.getByText("kari@alaia.test")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Mis viajes" })).toHaveAttribute("href", "/trips");
  });

  it("no ofrece acompañamiento si todos los viajes ya terminaron", async () => {
    const destination = {
      countryCode: "AR", countryName: "Argentina", cityId: "ba", cityName: "Buenos Aires",
      adminName: "CABA", latitude: 0, longitude: 0, timezone: "America/Argentina/Buenos_Aires",
    };
    const ended = {
      id: "t1", title: "BA", destination, baseStoryId: null, status: "active", role: "owner",
      updatedAt: "2026-07-01T00:00:00Z", startDateTime: "2020-07-18T09:00", endDateTime: "2020-07-21T22:00",
    };
    listTrips.mockResolvedValue({ trips: [ended] });
    renderPersonalPage();
    // Con viajes cargados el mensaje editorial deja de ser el de "sin viajes".
    await vi.waitFor(() => expect(screen.queryByText(/Toda historia empieza/i)).toBeNull());
    expect(screen.getByLabelText("Acompañamiento")).toHaveAttribute("data-eligible", "false");
  });

  it("ofrece acompañamiento si queda un viaje por vivir", async () => {
    listTrips.mockResolvedValue({
      trips: [{
        id: "t2", title: "Mendoza", destination: { timezone: "America/Argentina/Buenos_Aires", countryCode: "AR", countryName: "Argentina", cityId: "m", cityName: "Mendoza", adminName: "", latitude: 0, longitude: 0 },
        baseStoryId: null, status: "active", role: "owner", updatedAt: "2026-07-01T00:00:00Z",
        startDateTime: "2099-07-18T09:00", endDateTime: "2099-07-21T22:00",
      }],
    });
    renderPersonalPage();
    await vi.waitFor(() =>
      expect(screen.getByLabelText("Acompañamiento")).toHaveAttribute("data-eligible", "true"),
    );
  });
});
