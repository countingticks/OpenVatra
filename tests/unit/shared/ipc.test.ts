import { describe, expect, it } from 'vitest'
import { ipcChannels } from '../../../src/shared/ipc'

describe('ipcChannels', () => {
  it('holds exactly the 24 reviewed channels', () => {
    expect(Object.values(ipcChannels).sort()).toEqual([
      'app:api-key',
      'app:quit',
      'core:get-state',
      'core:open-core-log',
      'core:open-log',
      'core:restart',
      'core:state-changed',
      'files:export-chat',
      'files:link-source',
      'files:locations',
      'files:open-file',
      'files:open-folder',
      'files:open-in-own-app',
      'files:pick',
      'files:show-in-folder',
      'settings:changed',
      'settings:get',
      'settings:update',
      'window:close',
      'window:edit',
      'window:is-maximized',
      'window:maximized-changed',
      'window:minimize',
      'window:toggle-maximize'
    ])
  })
})
