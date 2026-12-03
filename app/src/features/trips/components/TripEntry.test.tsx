import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TripEntry } from "./TripEntry";
import { TripsIndex } from "./TripsIndex";
import type { Trip } from "../types";

const BASE_TRIP: Trip = {
  id: "1",
  title: "Luna de miel",
  destination: {
    countryCode: "AR",
    countryName: "Argentina",
    cityId: "nomi-111",
    cityName: "Buenos Aires",
    adminName: "CABA",
    latitude: -34.6037,
    longitude: -58.3816,
    timezone: "America/Argentina/Buenos_Aires",
  },
  baseStoryId: "ba-2026",
  status: "active",
  role: "owner",
  updatedAt: "2026-01-05T18:00:00.000Z",
};

function renderEntry(ui: React.ReactNode) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe("TripEntry", () => {
  it("muestra un estado editorial sereno cuando el viaje tiene fechas", () => {
    const now = new Date("2026-07-10T15:00:00-03:00");
    renderEntry(
      <ul>
        <TripEntry
          trip={{ ...BASE_TRIP, startDateTime: "2026-07-18T09:30", endDateTime: "2026-07-21T22:00" }}
          index={0}
          now={now}
        />
      </ul>,
    );
    expect(screen.getByText("La historia todavía está por comenzar.")).toBeInTheDocument();
  });

  it("no muestra countdown en viajes legacy sin fechas", () => {
    const now = new Date("2026-07-10T15:00:00-03:00");
    renderEntry(
      <ul>
        <TripEntry trip={{ ...BASE_TRIP, destination: "Ruta del vino" }} index={0} now={now} />
      </ul>,
    );
    expect(screen.queryByText(/Falta|Hoy comienza|Mañana comienza|Día \d|recuerdo/)).not.toBeInTheDocument();
  });

  it("muestra 'Hoy comienza esta historia.' el día de la llegada", () => {
    const now = new Date("2026-07-18T06:00:00-03:00");
    renderEntry(
      <ul>
        <TripEntry
          trip={{ ...BASE_TRIP, startDateTime: "2026-07-18T09:30", endDateTime: "2026-07-21T22:00" }}
          index={0}
          now={now}
        />
      </ul>,
    );
    expect(screen.getByText("Hoy comienza esta historia.")).toBeInTheDocument();
  });

  it("sigue mostrando el destino además del countdown", () => {
    const now = new Date("2026-07-10T15:00:00-03:00");
    renderEntry(
      <ul>
        <TripEntry
          trip={{ ...BASE_TRIP, startDateTime: "2026-07-18T09:30", endDateTime: "2026-07-21T22:00" }}
          index={0}
          now={now}
        />
      </ul>,
    );
    expect(screen.getByText("Buenos Aires, CABA")).toBeInTheDocument();
    expect(screen.getByText("La historia todavía está por comenzar.")).toBeInTheDocument();
  });

  it("no muestra countdown si falta solo una de las dos fechas", () => {
    const now = new Date("2026-07-10T15:00:00-03:00");
    const { container } = renderEntry(
      <ul>
        <TripEntry trip={{ ...BASE_TRIP, startDateTime: "2026-07-18T09:30" }} index={0} now={now} />
      </ul>,
    );
    expect(container.querySelector(".trip-entry-countdown")).toBeNull();
  });

  it("fechas con formato inválido: no rompe el render ni muestra NaN/Invalid Date", () => {
    const now = new Date("2026-07-10T15:00:00-03:00");
    const { container } = renderEntry(
      <ul>
        <TripEntry
          trip={{ ...BASE_TRIP, startDateTime: "esto-no-es-una-fecha", endDateTime: "2026-07-21T22:00" }}
          index={0}
          now={now}
        />
      </ul>,
    );
    expect(container.querySelector(".trip-entry-countdown")).toBeNull();
    expect(container.textContent).not.toMatch(/NaN/);
    expect(container.textContent).not.toMatch(/Invalid Date/);
  });

  it("destination como string (legacy) con fechas presentes igual no muestra countdown (sin timezone confiable)", () => {
    const now = new Date("2026-07-10T15:00:00-03:00");
    const { container } = renderEntry(
      <ul>
        <TripEntry
          trip={{
            ...BASE_TRIP,
            destination: "Buenos Aires",
            startDateTime: "2026-07-18T09:30",
            endDateTime: "2026-07-21T22:00",
          }}
          index={0}
          now={now}
        />
      </ul>,
    );
    expect(container.querySelector(".trip-entry-countdown")).toBeNull();
  });

  it("navega con React Router hacia la portada del viaje", () => {
    const now = new Date("2026-07-10T15:00:00-03:00");
    renderEntry(
      <ul>
        <TripEntry trip={BASE_TRIP} index={0} now={now} />
      </ul>,
    );

    expect(screen.getByRole("link", { name: /luna de miel/i })).toHaveAttribute("href", "/trips/1");
  });

  it("un viaje terminado se presenta como libro: fechas y 'Abrir el libro'", () => {
    const { container } = renderEntry(
      <TripEntry
        trip={{ ...BASE_TRIP, startDateTime: "2026-07-18T09:30", endDateTime: "2026-07-21T22:00" }}
        index={0}
        now={new Date("2026-09-01T12:00:00-03:00")}
        featured
      />,
    );
    expect(screen.getByText("Su libro")).toBeInTheDocument();
    expect(screen.getByText("Abrir el libro →")).toBeInTheDocument();
    expect(container.querySelector(".trip-entry-dates")?.textContent).toMatch(/julio/);
    expect(container.querySelector(".trip-entry--book")).not.toBeNull();
  });
});

describe("TripsIndex", () => {
  it("separa los viajes terminados como libros, después de los que vienen", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-01T12:00:00-03:00"));
    try {
      renderEntry(
        <TripsIndex
          trips={[
            { ...BASE_TRIP, id: "past", title: "Buenos Aires", startDateTime: "2026-07-18T09:30", endDateTime: "2026-07-21T22:00" },
            { ...BASE_TRIP, id: "next", title: "Mendoza", startDateTime: "2026-12-18T09:30", endDateTime: "2026-12-21T22:00" },
          ]}
        />,
      );
      const books = screen.getByRole("region", { name: "Libros vividos" });
      expect(within(books).getByRole("link", { name: /Buenos Aires/ })).toBeInTheDocument();
      expect(within(books).queryByRole("link", { name: /Mendoza/ })).toBeNull();
      expect(screen.getByRole("link", { name: /Mendoza/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sin viajes terminados conserva el índice único", () => {
    renderEntry(<TripsIndex trips={[BASE_TRIP]} />);
    expect(screen.queryByRole("region", { name: "Libros vividos" })).toBeNull();
  });
});
