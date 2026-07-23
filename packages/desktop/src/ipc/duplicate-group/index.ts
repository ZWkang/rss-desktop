import { getDuplicateGroupStatus, listDuplicateGroups, rebuildDuplicateGroups } from './handlers';

export const duplicateGroup = {
  getStatus: getDuplicateGroupStatus,
  list: listDuplicateGroups,
  rebuild: rebuildDuplicateGroups,
};
