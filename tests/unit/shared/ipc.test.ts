import { describe, expect, it } from 'vitest'
import { ipcChannels } from '../../../src/shared/ipc'

describe('ipcChannels', () => {
  it('holds exactly the 53 reviewed channels', () => {
    expect(Object.values(ipcChannels).sort()).toEqual([
      'app:api-key',
      'app:pause-summon-hotkey',
      'app:quit',
      'app:summon-hotkey',
      'browser:audible',
      'browser:back',
      'browser:clear-data',
      'browser:close',
      'browser:cover',
      'browser:forward',
      'browser:hide',
      'browser:new-tab',
      'browser:open',
      'browser:open-in-browser',
      'browser:place',
      'browser:read-file',
      'browser:reload',
      'browser:save-screenshot',
      'browser:set-muted',
      'browser:set-viewport',
      'browser:set-zoom',
      'browser:shortcut',
      'browser:state',
      'browser:stop',
      'core:get-state',
      'core:open-core-log',
      'core:open-log',
      'core:restart',
      'core:state-changed',
      'data:backup',
      'data:choose-restore',
      'data:confirm-restore',
      'data:import-chats',
      'data:undo-restore',
      'files:export-chat',
      'files:link-source',
      'files:locations',
      'files:open-file',
      'files:open-folder',
      'files:open-in-own-app',
      'files:pick',
      // 326 (SPEC-ux decision 14, decided in /deliver 2026-12-29, not yet seen by the owner).
      'files:show-export',
      'files:show-in-folder',
      'settings:changed',
      'settings:get',
      'settings:update',
      'window:close',
      'window:edit',
      'window:is-maximized',
      'window:maximized-changed',
      'window:minimize',
      'window:toggle-maximize',
      // 329 (SPEC-ux slice 5, approved with SPEC-audit.md slice 37).
      'window:zoom'
    ])
  })
})
