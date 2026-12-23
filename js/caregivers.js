// Caregiver labels (1.16, kept in 1.17 after the Care schedule was retired). Labels and colours only: not accounts,
// they do not grant or limit access. B and A are the same letters the sync uses for Bart's and Ali's phones.
export const CG = {
  B: { name: 'Bart', ini: 'B' },
  A: { name: 'Ali', ini: 'A' },
  N: { name: 'Noni', ini: 'N' },
  S: { name: 'Babysitter', ini: 'BS' },
};
export const CG_IDS = ['A', 'B', 'N', 'S'];
export const cgName = id => (CG[id] ? CG[id].name : 'Not set');
export const sw = (id, cls = '') => `<span class="cgs cg-${CG[id] ? id : 'X'}${cls ? ' ' + cls : ''}" aria-hidden="true">${CG[id] ? CG[id].ini : '?'}</span>`;
