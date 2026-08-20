import { describe, expect, test } from 'bun:test';

import { desktopRuntimeSettingsSchema, updateDesktopRuntimeSettingsSchema } from './index';

describe('desktop runtime settings contracts', () => {
  test('accepts the confirmed boolean setting at the Electron IPC boundary', () => {
    expect(desktopRuntimeSettingsSchema.parse({ preventSystemSleep: false })).toEqual({ preventSystemSleep: false });
    expect(updateDesktopRuntimeSettingsSchema.parse({ preventSystemSleep: true })).toEqual({
      preventSystemSleep: true,
    });
  });

  test.each([{}, { preventSystemSleep: 'yes' }, { preventSystemSleep: true, blockerId: 42 }])(
    'rejects malformed or expanded runtime settings: %o',
    (value) => {
      expect(() => desktopRuntimeSettingsSchema.parse(value)).toThrow();
      expect(() => updateDesktopRuntimeSettingsSchema.parse(value)).toThrow();
    },
  );
});
