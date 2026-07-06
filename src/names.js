const ADJECTIVES = [
  'Forgotten', 'Sunken', 'Howling', 'Obsidian', 'Gilded', 'Withered',
  'Shattered', 'Silent', 'Crimson', 'Ashen', 'Umbral', 'Frozen',
  'Weeping', 'Endless', 'Blighted', 'Molten', 'Hollow', 'Buried',
  'Screaming', 'Pale', 'Rotting', 'Starless', 'Thorned', 'Drowned',
];

const PLACES = [
  'Reliquary', 'Catacombs', 'Vaults', 'Sanctum', 'Warrens', 'Crypt',
  'Halls', 'Undercroft', 'Ossuary', 'Labyrinth', 'Depths', 'Bastion',
  'Cloister', 'Foundry', 'Menagerie', 'Archive', 'Oubliette', 'Barrow',
];

const SYL_A = [
  'Gol', 'Mor', 'Vha', 'Kar', 'Zul', 'Thra', 'Ish', 'Or', 'Bel',
  'Naz', 'Ur', 'Xal', 'Dre', 'Vor', 'Ska', 'Ny', 'Ghol', 'Az',
];

const SYL_B = [
  'ek', 'gath', 'im', 'oth', 'aku', 'esh', 'un', 'ar', 'ix',
  'or', 'al', 'eth', 'ith', 'ug', 'ost', 'ael',
];

export function dungeonName(rng) {
  const adj = rng.pick(ADJECTIVES);
  const place = rng.pick(PLACES);
  const who = rng.chance(0.55)
    ? `${rng.pick(SYL_A)}'${rng.pick(SYL_B)}`
    : `${rng.pick(SYL_A)}${rng.pick(SYL_B)}`;

  const roll = rng.next();
  if (roll < 0.55) return `The ${adj} ${place} of ${who}`;
  if (roll < 0.8) return `The ${place} of ${who}`;
  return `${who}'s ${adj} ${place}`;
}
