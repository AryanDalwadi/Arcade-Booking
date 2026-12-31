export const bookingToolDeclarations = [
  {
    name: 'get_venues',
    description: 'List live arcade venues. Optionally filter by city or location, venueId, or guestCount using package min/max guests.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'City name such as Gurugram' },
        location: { type: 'string', description: 'Mall, city, or venue name fragment' },
        venueId: { type: 'string', description: 'Venue UUID' },
        guestCount: { type: 'integer', description: 'Party guest count used to filter venues that can host that size' },
      },
    },
  },
  {
    name: 'get_venue_details',
    description: 'Get one venue with hours, party rooms, packages, and machines.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        venueId: { type: 'string', description: 'Venue UUID' },
      },
      required: ['venueId'],
    },
  },
  {
    name: 'get_packages',
    description: 'List party packages. Use venue packages when venueId is known, otherwise package templates. Identify packages by packageCode.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        venueId: { type: 'string' },
        packageCode: { type: 'string' },
        guestCount: { type: 'integer' },
      },
    },
  },
  {
    name: 'get_games',
    description: 'Discover arcade machines. Optionally quote a duration. This is discovery only; machine checkout stays on the Book page.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        machineId: { type: 'string' },
        durationMinutes: { type: 'integer' },
        query: { type: 'string' },
      },
    },
  },
  {
    name: 'check_booking_availability',
    description: 'Check live party slot availability for a venue, package, and date the customer already stated. Never invent slots or assume today, tomorrow, or a weekend date.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        venueId: { type: 'string' },
        packageCode: { type: 'string' },
        bookingDate: { type: 'string', description: 'YYYY-MM-DD' },
      },
      required: ['venueId', 'packageCode', 'bookingDate'],
    },
  },
  {
    name: 'calculate_booking_price',
    description: 'Get the live tax-inclusive party quote for a date the customer already stated. Never compute the total yourself or assume a date.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        venueId: { type: 'string' },
        packageCode: { type: 'string' },
        guestCount: { type: 'integer' },
        bookingDate: { type: 'string', description: 'YYYY-MM-DD' },
        clock: { type: 'string', description: 'HH:MM start time from availability' },
        couponCode: { type: 'string' },
      },
      required: ['venueId', 'packageCode', 'guestCount', 'bookingDate', 'clock'],
    },
  },
  {
    name: 'get_booking_requirements',
    description: 'Return booking rules, package guest limits, required wizard fields, and that OTP is needed at claim and pay.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        venueId: { type: 'string' },
        packageCode: { type: 'string' },
      },
    },
  },
];
