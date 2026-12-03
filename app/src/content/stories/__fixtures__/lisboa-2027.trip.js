// Viaje de ejemplo (Lisboa, aniversario) para la prueba de punta a punta del
// pedido editorial: brief → prompt → Story Package escrito por una IA siguiendo
// ese prompt (lisboa-2027.story.json) → motor. Forma de entrada del wizard.

export const LISBOA_2027_TRIP_ID = '65a0000000000000000000aa';

export const LISBOA_2027_TRIP_INPUT = Object.freeze({
  title: 'Lisboa, cinco años',
  destination: {
    countryCode: 'PT',
    countryName: 'Portugal',
    cityId: 'nomi-lis',
    cityName: 'Lisboa',
    latitude: 38.7223,
    longitude: -9.1393,
    timezone: 'Europe/Lisbon',
  },
  startDateTime: '2027-03-12T11:30',
  endDateTime: '2027-03-15T19:00',
  travelCompanions: 'partner',
  expectedTravelers: 2,
  travelReason: 'anniversary',
  travelStyle: ['cultural', 'gastronomic'],
  travelBudgetStyle: 'balanced',
  travelPace: 'balanced',
  accommodation: { type: 'hotel', name: 'Hotel do Chiado', neighborhood: 'Chiado', latitude: 38.7148, longitude: -9.1405 },
  travelContext: 'Nos gusta caminar y los miradores',
  travelerNames: ['Camilo', 'Kari'],
  specialOccasion: { kind: 'anniversary', date: '2027-03-14', note: 'Cumplimos 5 años' },
});
