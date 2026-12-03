import type { Trip } from "../types";
import { TripEntry, isTripFinished } from "./TripEntry";

// Índice de viajes. Los terminados se separan como lo que ya son: libros, con
// sus fechas, después de las historias que todavía están por vivirse.
export function TripsIndex({ trips }: { trips: Trip[] }) {
  // Un solo "ahora" para todo el índice — todos los viajes de la lista miden
  // su estado temporal contra el mismo instante, no uno por render de fila.
  const now = new Date();
  const books = trips.filter((trip) => isTripFinished(trip, now));
  const stories = trips.filter((trip) => !isTripFinished(trip, now));

  if (books.length === 0) {
    return (
      <ul className="trips-index">
        {stories.map((trip, index) => (
          <TripEntry key={trip.id} trip={trip} index={index} now={now} />
        ))}
      </ul>
    );
  }

  return (
    <>
      {stories.length > 0 && (
        <ul className="trips-index">
          {stories.map((trip, index) => (
            <TripEntry key={trip.id} trip={trip} index={index} now={now} />
          ))}
        </ul>
      )}
      <section className="trips-books" aria-labelledby="trips-books-title">
        <h2 id="trips-books-title" className="trips-section-title">
          Libros vividos
        </h2>
        <ul className="trips-index trips-index--books">
          {books.map((trip, index) => (
            <TripEntry key={trip.id} trip={trip} index={index} now={now} />
          ))}
        </ul>
      </section>
    </>
  );
}
