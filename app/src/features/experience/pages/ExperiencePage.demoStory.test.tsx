// La demo DEV `/experience?demoStory=<fixture>` monta una historia escrita por una
// IA (sin imágenes ni video): la portada se lee, los hallazgos y el plan B del día
// no se pierden y el día ofrece su recorrido en Google Maps.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { sessionQueryKey } from "@/features/auth/hooks/useSession";
import ExperiencePage from "./ExperiencePage";

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(sessionQueryKey, { user: null });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/experience" element={<ExperiencePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("ExperiencePage — demo DEV de una historia generada por IA", () => {
  it("antes del viaje, sin video de apertura, la portada muestra título y bienvenida", async () => {
    renderAt("/experience?demoStory=lisboa-2027&now=2027-03-01");
    expect(await screen.findByRole("heading", { name: "Lisboa, cinco años" })).toBeInTheDocument();
    expect(screen.getByText(/Cinco años juntos, y una ciudad nueva/)).toBeInTheDocument();
  });

  it("un día abierto muestra el plan B, un hallazgo y el enlace al recorrido", async () => {
    renderAt("/experience?demoStory=lisboa-2027&now=2027-03-12");
    fireEvent.click(await screen.findByRole("button", { name: "Abrir este día" }));
    expect(await screen.findByText("Si el día cambia")).toBeInTheDocument();
    expect(screen.getByText(/calçada portuguesa/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Ver el recorrido del día" });
    const url = new URL(link.getAttribute("href") ?? "");
    expect(url.searchParams.get("origin")).toBe("38.7148,-9.1405");
    expect(url.searchParams.get("travelmode")).toBe("walking");
  });

  it("una historia de prueba inexistente lo dice en vez de caer a otra", async () => {
    renderAt("/experience?demoStory=no-existe");
    expect(await screen.findByRole("alert")).toHaveTextContent('No existe la historia de prueba "no-existe".');
  });
});
