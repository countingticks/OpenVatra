import { describe, expect, it } from 'vitest'
import { isPageState } from '../../../src/shared/browser'

describe('isPageState', () => {
  const state = {
    tab: 1,
    url: 'https://example.com/',
    title: 'Example',
    loading: false,
    canGoBack: true,
    canGoForward: false,
    failure: null
  }

  it.each([null, 'unreachable', 'local', 'certificate', 'file', 'crashed'])(
    'accepts the failure %j',
    (failure) => expect(isPageState({ ...state, failure })).toBe(true)
  )

  it.each(Object.keys(state))('rejects a state without %s', (member) => {
    const others = Object.entries(state).filter(([key]) => key !== member)
    expect(isPageState(Object.fromEntries(others))).toBe(false)
  })

  it.each([
    null,
    'state',
    { ...state, tab: '1' },
    { ...state, url: 5 },
    { ...state, title: null },
    { ...state, loading: 'yes' },
    { ...state, canGoBack: 1 },
    { ...state, canGoForward: 0 },
    { ...state, failure: 'timeout' },
    { ...state, failure: 1 }
  ])('rejects %j', (value) => expect(isPageState(value)).toBe(false))
})
