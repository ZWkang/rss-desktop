import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { VitePlugin } from '@electron-forge/plugin-vite';
import type { ForgeConfig, IForgePlugin } from '@electron-forge/shared-types';

const require = createRequire(import.meta.url);
const electronExecutablePath = require('electron') as string;
const sidecarRuntimePath = resolve(import.meta.dirname, '../server/dist/sidecar/agent-collab-bun');
const sidecarEntrypointPath = resolve(import.meta.dirname, '../server/dist/sidecar/agent-collab-server.js');
const advancedSearchPocPath = resolve(import.meta.dirname, '../server/dist/sidecar/advanced-search-runtime-poc.js');
const searchResourcesPath = resolve(import.meta.dirname, '../server/dist/sidecar/search-resources');

const rootElectronStartPlugin: IForgePlugin = {
  __isElectronForgePlugin: true,
  name: 'root-electron-start',
  init() {},
  async startLogic() {
    return electronExecutablePath;
  },
};

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    extraResource: [sidecarRuntimePath, sidecarEntrypointPath, advancedSearchPocPath, searchResourcesPath],
  },
  rebuildConfig: {},
  makers: [new MakerSquirrel({}), new MakerZIP({}, ['darwin']), new MakerRpm({}), new MakerDeb({})],
  publishers: [],
  plugins: [
    rootElectronStartPlugin,
    new VitePlugin({
      build: [
        {
          entry: 'src/main.ts',
          config: 'vite.main.config.mts',
          target: 'main',
        },
        {
          entry: 'src/preload.ts',
          config: 'vite.preload.config.mts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mts',
        },
      ],
    }),

    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
