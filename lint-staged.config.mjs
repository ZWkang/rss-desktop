import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('.', import.meta.url));
const immutableAdvancedSearchResourceRoot = `${resolve(
  repositoryRoot,
  'packages/server/resources/advanced-search',
)}${sep}`;

export function excludeImmutableAdvancedSearchResources(filenames) {
  return filenames.filter((filename) => {
    const absolutePath = resolve(repositoryRoot, filename);
    return (
      absolutePath !== immutableAdvancedSearchResourceRoot.slice(0, -sep.length) &&
      !absolutePath.startsWith(immutableAdvancedSearchResourceRoot)
    );
  });
}

function createCommand(command, filenames) {
  const lintableFilenames = excludeImmutableAdvancedSearchResources(filenames);
  if (lintableFilenames.length === 0) return [];
  return `${command} ${lintableFilenames.map((filename) => JSON.stringify(filename)).join(' ')}`;
}

export default {
  '*.{js,jsx,ts,tsx,mjs,cjs}': (filenames) => createCommand('oxlint --fix', filenames),
  '*.{js,jsx,ts,tsx,mjs,cjs,json,yml,yaml,md}': (filenames) =>
    createCommand('prettier --write --ignore-unknown', filenames),
};
