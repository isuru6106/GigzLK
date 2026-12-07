// UI-only synthetic inventory; never a live API fallback.
export type Job = { id: string; title: string; location: string; category: string; description: string; schedule: string };
export const demoJobs: readonly Job[] = [
  { id: 'sample-cafe', title: 'Café service assistant', location: 'Colombo', category: 'Hospitality', description: 'A sample opportunity helping a café team with service and preparation.', schedule: 'Sample weekend shift · Schedule not confirmed' },
  { id: 'sample-events', title: 'Event setup assistant', location: 'Kandy', category: 'Events', description: 'A sample opportunity preparing a venue and supporting an event team.', schedule: 'Sample daytime shift · Schedule not confirmed' },
  { id: 'sample-retail', title: 'Retail floor assistant', location: 'Galle', category: 'Retail', description: 'A sample opportunity organising shelves and helping on a shop floor.', schedule: 'Sample evening shift · Schedule not confirmed' }
];
