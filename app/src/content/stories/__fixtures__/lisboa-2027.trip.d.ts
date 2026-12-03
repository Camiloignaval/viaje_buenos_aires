export const LISBOA_2027_TRIP_ID: string;
export const LISBOA_2027_TRIP_INPUT: Readonly<{
  title: string;
  destination: {
    countryCode: string;
    countryName: string;
    cityId: string;
    cityName: string;
    latitude: number;
    longitude: number;
    timezone: string;
  };
  startDateTime: string;
  endDateTime: string;
  travelCompanions: string;
  expectedTravelers: number;
  travelReason: string;
  travelStyle: string[];
  travelBudgetStyle: string;
  travelPace: string;
  accommodation: { type: string; name: string; neighborhood: string; latitude: number; longitude: number };
  travelContext: string;
  travelerNames: string[];
  specialOccasion: { kind: string; date: string; note: string };
}>;
